import { $ } from 'bun'
import { createHash } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'

import { generateTraps } from './gen/vesc_if_traps.ts'
import { generate as generateConfParser } from './gen/xmlconf2c.ts'
import { firmwareInputsHeader } from './inputs.ts'
import type { FirmwareEntry, FirmwarePair, GitRef, PackageEntry, SourceEntry } from './manifest.ts'
import { waitForProcessGroup } from './process-timeout.ts'

export const FIRMWARE_CACHE_DIR = join(import.meta.dir, '../../../.cache/virtual-fw')

const SHIM_DIR = join(import.meta.dir, 'shim')
const PKG_PREFIX = join(SHIM_DIR, 'pkg_prefix.h')
const PKG_GLUE = join(SHIM_DIR, 'pkg_glue.c')
const RECIPE_FILES = ['builder.ts', 'inputs.ts', 'gen/vesc_if_traps.ts', 'gen/xmlconf2c.ts']
const CFLAGS = ['-std=gnu99', '-O1', '-g', '-fPIC', '-Wno-everything']
const HARDWARE = ['-DHW_HEADER="hw_60.h"', '-DHW_SOURCE="hw_60.c"']
const META_FILE = 'meta.json'
const SHARED_EXT = process.platform === 'darwin' ? 'dylib' : 'so'
const CLANG_ARCH: Partial<Record<NodeJS.Architecture, string>> = { arm64: 'arm64', x64: 'x86_64' }
const REPO_LOCK_POLL_MS = 100
const REPO_LOCK_STALE_MS = 10 * 60_000
const FETCH_TIMEOUT_MS = 90_000
const FETCH_RETRY_DELAY_MS = 2_000
const TRANSIENT_FETCH_ERROR =
  /could not resolve host|failed to connect|timed? ?out|connection (reset|closed|refused)|network is unreachable|remote end hung up|early EOF|HTTP\/[23] stream|HTTP (?:408|429|5\d\d)|returned error: (?:408|429|5\d\d)|TLS connection was non-properly terminated/i

export interface BuildOptions {
  cacheDir?: string
  refresh?: boolean
  log?: (line: string) => void
  signal?: AbortSignal
}

export interface BuiltFirmware {
  entry: FirmwareEntry
  commit: string
  dir: string
  library: string
  includeDir: string
  major: number
  minor: number
  testVersion: number
  mcconfSignature: number
}

export interface BuiltPackage {
  entry: PackageEntry
  commit: string
  dir: string
  library: string
  settingsXml: string
  name: string
  version: string
  configSignature: number
  configLength: number
}

export interface BuiltPair {
  firmware: BuiltFirmware
  pkg: BuiltPackage
}

export interface PackageSources {
  sources: string[]
  includeDirs: string[]
  output: string
}

type FirmwareMeta = Pick<
  BuiltFirmware,
  'commit' | 'major' | 'minor' | 'testVersion' | 'mcconfSignature'
>
type PackageMeta = Pick<
  BuiltPackage,
  'commit' | 'name' | 'version' | 'configSignature' | 'configLength'
>

const inFlight = new Map<string, Promise<unknown>>()
let recipeHash: Promise<string> | null = null

export async function buildPair(
  pair: FirmwarePair,
  options: BuildOptions = {},
): Promise<BuiltPair> {
  const firmware = buildFirmware(pair.firmware, options)
  const pkg = buildPackage(pair.pkg, options)
  await Promise.allSettled([firmware, pkg])
  return { firmware: await firmware, pkg: await pkg }
}

export async function buildFirmware(
  entry: FirmwareEntry,
  options: BuildOptions = {},
): Promise<BuiltFirmware> {
  const { signal } = options
  const meta = await buildCached<FirmwareMeta>('vfw', entry, options, async (src, out, work) => {
    const objDir = join(work, 'obj')
    await mkdir(join(out, 'include'), { recursive: true })
    await mkdir(objDir, { recursive: true })
    const header = await readFile(join(src, 'lispBM/c_libs/vesc_c_if.h'), 'utf8')
    await writeFile(join(work, 'vesc_if_traps.inc'), generateTraps(header))
    await writeFile(join(work, 'vfw_inputs.h'), firmwareInputsHeader())
    await writeFile(
      join(work, 'lib_get_cfg.inc'),
      extractLibGetCfg(await readFile(join(src, 'lispBM/lispif_c_lib.c'), 'utf8')),
    )
    const hwCrc = (await readFile(join(src, 'comm/commands.c'), 'utf8')).includes(
      'main_calc_hw_crc',
    )
    const bldcFlags = [
      ...CFLAGS,
      ...HARDWARE,
      ...(hwCrc ? ['-DVFW_HAS_HW_CRC'] : []),
      ...[join(SHIM_DIR, 'bldc_stubs'), SHIM_DIR, work, src].map((dir) => `-I${dir}`),
      ...[
        'util',
        'hwconf',
        'hwconf/trampa/vesc6',
        'motor',
        'imu',
        'comm',
        'applications',
        'encoder',
        'lispBM',
      ].map((dir) => `-I${join(src, dir)}`),
    ]
    const coreFlags = [
      ...CFLAGS,
      '-Wall',
      '-DIS_VESC_LIB',
      ...[join(src, 'lispBM/c_libs'), work, SHIM_DIR].map((dir) => `-I${dir}`),
    ]
    const objects = await compileAll(
      [
        ...[
          join(SHIM_DIR, 'fw_bldc.c'),
          join(src, 'confgenerator.c'),
          join(src, 'conf_custom.c'),
          join(src, 'util/buffer.c'),
          ...(hwCrc ? [join(src, 'util/crc.c')] : []),
        ].map((source) => ({ source, flags: bldcFlags })),
        { source: join(SHIM_DIR, 'fw_core.c'), flags: coreFlags },
      ],
      objDir,
      signal,
    )
    await link(join(out, `libvfw.${SHARED_EXT}`), objects, [], signal)
    await copyFile(join(src, 'lispBM/c_libs/vesc_c_if.h'), join(out, 'include/vesc_c_if.h'))
    const confGeneral = await readFile(join(src, 'conf_general.h'), 'utf8')
    const confGenerator = await readFile(join(src, 'confgenerator.h'), 'utf8')
    return {
      major: defineNumber(confGeneral, 'FW_VERSION_MAJOR'),
      minor: defineNumber(confGeneral, 'FW_VERSION_MINOR'),
      testVersion: defineNumber(confGeneral, 'FW_TEST_VERSION_NUMBER'),
      mcconfSignature: defineNumber(confGenerator, 'MCCONF_SIGNATURE'),
    }
  })
  return {
    entry,
    ...meta.value,
    dir: meta.dir,
    library: join(meta.dir, `libvfw.${SHARED_EXT}`),
    includeDir: join(meta.dir, 'include'),
  }
}

export async function buildPackage(
  entry: PackageEntry,
  options: BuildOptions = {},
): Promise<BuiltPackage> {
  const meta = await buildCached<PackageMeta>(
    'pkg',
    entry,
    options,
    async (src, out, work, commit) => {
      const genDir = join(work, 'gen')
      const confDir = join(genDir, 'conf')
      const parser = generateConfParser(join(src, 'src/conf/settings.xml'), confDir)
      const version = (await readFile(join(src, 'version'), 'utf8')).trim()
      const name = (await readFile(join(src, 'package_name'), 'utf8')).trim().slice(0, 20)
      const [major, minor, patchWithSuffix = ''] = version.split('.')
      const dash = patchWithSuffix.indexOf('-')
      const template = await readFile(join(src, 'src/conf/conf_general.h.in'), 'utf8')
      await writeFile(
        join(confDir, 'conf_general.h'),
        template
          .replaceAll('{{PACKAGE_NAME}}', name)
          .replaceAll('{{VERSION}}', version)
          .replaceAll('{{MAJOR_VERSION}}', major)
          .replaceAll('{{MINOR_VERSION}}', minor)
          .replaceAll(
            '{{PATCH_VERSION}}',
            dash < 0 ? patchWithSuffix : patchWithSuffix.slice(0, dash),
          )
          .replaceAll(
            '{{VERSION_SUFFIX}}',
            dash < 0 ? '' : patchWithSuffix.slice(dash + 1, dash + 21),
          )
          .replaceAll('{{GIT_HASH}}', commit.slice(0, 8)),
      )
      const lib = join(src, 'vesc_pkg_lib')
      const sources = [
        ...(await cFiles(join(src, 'src'))),
        ...(await cFiles(join(src, 'src/filters'))),
        ...(await cFiles(join(src, 'src/lib'))),
        join(src, 'src/conf/buffer.c'),
        join(confDir, 'confparser.c'),
        join(confDir, 'confxml.c'),
        join(lib, 'utils/utils.c'),
        join(lib, 'utils/rb.c'),
      ].filter((source) => existsSync(source))
      await compilePackageLibrary(
        {
          sources,
          includeDirs: [
            genDir,
            join(src, 'src'),
            join(src, 'src/conf'),
            confDir,
            lib,
            join(lib, 'utils'),
            join(lib, 'stdperiph_stm32f4/CMSIS/include'),
            join(lib, 'stdperiph_stm32f4/CMSIS/ST'),
            join(lib, 'stdperiph_stm32f4/inc'),
          ],
          output: join(out, `libpkg.${SHARED_EXT}`),
        },
        join(work, 'obj'),
        options.signal,
      )
      await copyFile(join(src, 'src/conf/settings.xml'), join(out, 'settings.xml'))
      return {
        name,
        version,
        configSignature: parser.signature,
        configLength: parser.length,
      }
    },
  )
  return {
    entry,
    ...meta.value,
    dir: meta.dir,
    library: join(meta.dir, `libpkg.${SHARED_EXT}`),
    settingsXml: join(meta.dir, 'settings.xml'),
  }
}

export async function compilePackageLibrary(
  { sources, includeDirs, output }: PackageSources,
  objDir: string,
  signal?: AbortSignal,
): Promise<string> {
  await mkdir(objDir, { recursive: true })
  const flags = [
    ...CFLAGS,
    '-fvisibility=hidden',
    '-DIS_VESC_LIB',
    '-include',
    PKG_PREFIX,
    ...includeDirs.map((dir) => `-I${dir}`),
  ]
  const objects = await compileAll(
    [...sources, PKG_GLUE].map((source) => ({ source, flags })),
    objDir,
    signal,
  )
  const undefinedFlags =
    process.platform === 'darwin' ? ['-undefined', 'error'] : ['-Wl,--no-undefined']
  await link(output, objects, undefinedFlags, signal)
  return output
}

async function buildCached<Meta extends { commit: string }>(
  kind: 'vfw' | 'pkg',
  entry: SourceEntry,
  options: BuildOptions,
  build: (src: string, out: string, work: string, commit: string) => Promise<Omit<Meta, 'commit'>>,
): Promise<{ dir: string; value: Meta }> {
  if (process.platform !== 'darwin' && process.platform !== 'linux') {
    throw new Error('Firmware emulator builds need macOS or Linux clang')
  }
  const arch = clangArch()
  const cacheDir = options.cacheDir ?? FIRMWARE_CACHE_DIR
  const log = options.log ?? (() => {})
  const { signal } = options
  signal?.throwIfAborted()
  const commit = await resolveCommit(entry, cacheDir, options.refresh ?? false, signal)
  const key = createHash('sha256')
    .update(`${kind}\0${process.platform}\0${arch}\0${commit}\0${await recipe()}`)
    .digest('hex')
    .slice(0, 16)
  const dir = join(cacheDir, 'build', `${kind}-${entry.id.replace(/[^\w.-]/g, '_')}-${key}`)
  const pending = inFlight.get(dir)
  if (pending) return pending as Promise<{ dir: string; value: Meta }>
  const task = (async () => {
    const metaPath = join(dir, META_FILE)
    if (existsSync(metaPath))
      return { dir, value: JSON.parse(await readFile(metaPath, 'utf8')) as Meta }
    const work = `${dir}.tmp-${process.pid}-${Date.now()}`
    const src = join(work, 'src')
    const out = join(work, 'out')
    try {
      log(`building ${kind} ${entry.id} @ ${commit.slice(0, 8)}`)
      await mkdir(src, { recursive: true })
      await mkdir(out, { recursive: true })
      await run(
        [
          'sh',
          '-c',
          'git -C "$1" archive --format=tar "$2" | tar -x -C "$3"',
          'sh',
          repoDir(cacheDir, entry),
          commit,
          src,
        ],
        signal,
      )
      const value = { commit, ...(await build(src, out, work, commit)) } as Meta
      await writeFile(join(out, META_FILE), `${JSON.stringify(value, null, 2)}\n`)
      try {
        await rename(out, dir)
      } catch (error) {
        if (!existsSync(metaPath)) throw error
      }
      log(`built ${relative(cacheDir, dir)}`)
      return { dir, value: JSON.parse(await readFile(metaPath, 'utf8')) as Meta }
    } finally {
      await rm(work, { recursive: true, force: true })
    }
  })()
  inFlight.set(dir, task)
  try {
    return await task
  } finally {
    inFlight.delete(dir)
  }
}

function repoDir(cacheDir: string, entry: SourceEntry): string {
  return join(cacheDir, 'upstream', `${entry.repo.id}.git`)
}

function refSpec(ref: GitRef): { local: string; fetch: string } {
  if ('branch' in ref)
    return {
      local: `refs/remotes/origin/${ref.branch}`,
      fetch: `+refs/heads/${ref.branch}:refs/remotes/origin/${ref.branch}`,
    }
  if ('tag' in ref)
    return { local: `refs/tags/${ref.tag}`, fetch: `+refs/tags/${ref.tag}:refs/tags/${ref.tag}` }
  return { local: ref.commit, fetch: ref.commit }
}

function resolveCommit(
  entry: SourceEntry,
  cacheDir: string,
  refresh: boolean,
  signal: AbortSignal | undefined,
): Promise<string> {
  const dir = repoDir(cacheDir, entry)
  return withRepoLock(dir, signal, async () => {
    if (!existsSync(join(dir, 'HEAD'))) await run(['git', 'init', '--bare', '-q', dir], signal)
    const origin = await $`git -C ${dir} config --get remote.origin.url`.quiet().nothrow()
    const originMoved = origin.exitCode === 0 && origin.stdout.toString().trim() !== entry.repo.url
    if (origin.exitCode !== 0)
      await run(['git', '-C', dir, 'remote', 'add', 'origin', entry.repo.url], signal)
    if (originMoved)
      await run(['git', '-C', dir, 'remote', 'set-url', 'origin', entry.repo.url], signal)
    const { local, fetch } = refSpec(entry.ref)
    const verify = () =>
      $`git -C ${dir} rev-parse --verify -q ${`${local}^{commit}`}`.quiet().nothrow()
    let resolved = refresh || originMoved ? null : await verify()
    if (!resolved || resolved.exitCode !== 0) {
      await fetchRef(dir, entry.repo.url, fetch, signal)
      resolved = await verify()
    }
    if (resolved.exitCode !== 0) throw new Error(`${entry.repo.url}: cannot resolve ${local}`)
    return resolved.stdout.toString().trim()
  })
}

async function fetchRef(
  dir: string,
  url: string,
  ref: string,
  signal: AbortSignal | undefined,
): Promise<void> {
  for (const attempt of [1, 2]) {
    signal?.throwIfAborted()
    const proc = Bun.spawn(['git', '-C', dir, 'fetch', '-q', '--depth', '1', 'origin', ref], {
      detached: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      stdout: 'ignore',
      stderr: 'pipe',
    })
    const [end, stderr] = await Promise.all([
      waitForProcessGroup(proc, { timeoutMs: FETCH_TIMEOUT_MS, signal }),
      new Response(proc.stderr).text(),
    ])
    if (end === 'aborted') signal!.throwIfAborted()
    const timedOut = end === 'timedOut'
    if (!timedOut && proc.exitCode === 0) return
    const reason = timedOut ? `timed out after ${FETCH_TIMEOUT_MS} ms` : stderr.trim()
    const message = `git fetch ${url} ${ref}: ${reason || (proc.signalCode ?? proc.exitCode)}`
    if (attempt === 2 || (!timedOut && !TRANSIENT_FETCH_ERROR.test(stderr))) {
      throw new Error(message)
    }
    console.warn(`${message}; retrying in ${FETCH_RETRY_DELAY_MS} ms`)
    await abortableSleep(FETCH_RETRY_DELAY_MS, signal)
  }
}

async function withRepoLock<T>(
  dir: string,
  signal: AbortSignal | undefined,
  task: () => Promise<T>,
): Promise<T> {
  const lock = `${dir}.lock`
  await mkdir(dirname(lock), { recursive: true })
  for (;;) {
    signal?.throwIfAborted()
    try {
      await mkdir(lock)
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    const held = statSync(lock, { throwIfNoEntry: false })
    if (held && Date.now() - held.mtimeMs > REPO_LOCK_STALE_MS)
      await rm(lock, { recursive: true, force: true })
    else await abortableSleep(REPO_LOCK_POLL_MS, signal)
  }
  try {
    return await task()
  } finally {
    await rm(lock, { recursive: true, force: true })
  }
}

function clangArch(): string {
  const arch = CLANG_ARCH[process.arch]
  if (!arch) throw new Error(`Firmware emulator builds do not support ${process.arch}`)
  return arch
}

function recipe(): Promise<string> {
  recipeHash ??= (async () => {
    const hash = createHash('sha256')
    const shimFiles = (await readdir(SHIM_DIR, { recursive: true, withFileTypes: true }))
      .filter((file) => file.isFile())
      .map((file) => join(file.parentPath, file.name))
    const files = [...RECIPE_FILES.map((file) => join(import.meta.dir, file)), ...shimFiles].sort()
    for (const file of files) {
      hash.update(`${relative(import.meta.dir, file)}\0`)
      hash.update(await readFile(file))
    }
    hash.update((await $`clang --version`.quiet().text()).split('\n')[0])
    return hash.digest('hex')
  })()
  return recipeHash
}

async function compileAll(
  units: { source: string; flags: string[] }[],
  objDir: string,
  signal: AbortSignal | undefined,
): Promise<string[]> {
  const objects = units.map(({ source }, index) =>
    join(objDir, `${index}-${basename(source, '.c')}.o`),
  )
  let next = 0
  let failed = false
  const worker = async () => {
    while (!failed && next < units.length) {
      const index = next++
      const { source, flags } = units[index]
      try {
        const archFlags = process.platform === 'darwin' ? ['-arch', clangArch()] : []
        await run(['clang', ...archFlags, '-c', ...flags, source, '-o', objects[index]], signal)
      } catch (error) {
        failed = true
        throw error
      }
    }
  }
  const workers = Array.from({ length: Math.min(availableParallelism(), units.length) }, worker)
  await Promise.allSettled(workers)
  await Promise.all(workers)
  return objects
}

async function link(
  output: string,
  objects: string[],
  flags: string[],
  signal: AbortSignal | undefined,
): Promise<void> {
  const command =
    process.platform === 'darwin'
      ? ['clang', '-arch', clangArch(), '-dynamiclib', ...flags, '-o', output, ...objects]
      : ['clang', '-shared', ...flags, '-o', output, ...objects, '-lm', '-lpthread', '-ldl']
  await run(command, signal)
}

async function run(command: string[], signal: AbortSignal | undefined): Promise<void> {
  signal?.throwIfAborted()
  const proc = Bun.spawn(command, { detached: true, stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, end] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    waitForProcessGroup(proc, { signal }),
  ])
  if (end === 'aborted') signal!.throwIfAborted()
  if (proc.exitCode !== 0)
    throw new Error(
      `${command.slice(0, 3).join(' ')} failed (${proc.signalCode ?? proc.exitCode}):\n${stderr || stdout}`,
    )
}

function abortableSleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  signal?.throwIfAborted()
  if (!signal) return Bun.sleep(ms)
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

async function cFiles(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return []
  return (await readdir(dir))
    .filter((file) => file.endsWith('.c'))
    .sort()
    .map((file) => join(dir, file))
}

function extractLibGetCfg(source: string): string {
  const lines = source.split('\n')
  const out: string[] = []
  let inside = false
  for (const line of lines) {
    if (/^static (float|int) lib_get_cfg_(float|int)\(CFG_PARAM p\) \{/.test(line)) inside = true
    if (!inside) continue
    out.push(line)
    if (line.startsWith('}')) {
      inside = false
      out.push('')
    }
  }
  if (out.length === 0) throw new Error('lib_get_cfg_* not found in lispif_c_lib.c')
  return out.join('\n')
}

function defineNumber(header: string, name: string): number {
  const match = header.match(new RegExp(`#define\\s+${name}\\s+(\\d+)`))
  if (!match) throw new Error(`${name} not defined`)
  return Number.parseInt(match[1], 10)
}
