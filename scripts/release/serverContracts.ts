import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../..')

export const SERVER_CONTRACT_FILES = [
  'sync-batch-contract.json',
  'sync-pull-contract.json',
] as const

export type ServerContractFile = (typeof SERVER_CONTRACT_FILES)[number]
export type ServerContractContents = Record<ServerContractFile, string>

const APP_CONTRACT_DIR = 'modules/vescape-core/shared'
const SERVER_FIXTURES_DIR = 'src/sync/fixtures/apps'

export interface ServerCommandResult {
  exitCode: number
  stdout: string
  stderr: string
}

export interface ServerContractsDependencies {
  appRoot?: string
  serverRoot?: string
  run?: (
    command: 'git' | 'bun',
    args: string[],
    options: { cwd: string; inherit?: boolean },
  ) => Promise<ServerCommandResult>
}

export function defaultServerRoot(appRoot = ROOT): string {
  return process.env.VESCAPE_SERVER_DIR || join(appRoot, '..', 'vescape-server')
}

async function runCommand(
  command: 'git' | 'bun',
  args: string[],
  options: { cwd: string; inherit?: boolean },
): Promise<ServerCommandResult> {
  const inherit = options.inherit ?? false
  const child = Bun.spawn([command, ...args], {
    cwd: options.cwd,
    stdin: inherit ? 'inherit' : 'ignore',
    stdout: inherit ? 'inherit' : 'pipe',
    stderr: inherit ? 'inherit' : 'pipe',
  })
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    inherit ? Promise.resolve('') : new Response(child.stdout).text(),
    inherit ? Promise.resolve('') : new Response(child.stderr).text(),
  ])
  return { exitCode, stdout: stdout.trimEnd(), stderr: stderr.trim() }
}

function requireOk(result: ServerCommandResult, label: string): string {
  if (result.exitCode !== 0) {
    const detail = result.stderr || result.stdout
    throw new Error(detail ? `${label}: ${detail}` : label)
  }
  return result.stdout
}

export async function verifyServerRepoReady(
  serverRoot: string,
  run: NonNullable<ServerContractsDependencies['run']> = runCommand,
): Promise<void> {
  if (!existsSync(serverRoot)) {
    throw new Error(`vescape-server repo not found at ${serverRoot}`)
  }
  const branch = requireOk(
    await run('git', ['branch', '--show-current'], { cwd: serverRoot }),
    'Cannot read vescape-server branch',
  )
  if (branch !== 'dev') {
    throw new Error(`vescape-server must be on dev, currently ${branch || 'detached HEAD'}`)
  }
  const status = requireOk(
    await run('git', ['status', '--porcelain'], { cwd: serverRoot }),
    'Cannot inspect vescape-server working tree',
  )
  if (status.trim().length > 0) {
    throw new Error('Commit or stash changes in vescape-server before releasing')
  }
  requireOk(
    await run('git', ['fetch', 'origin', 'dev', 'main'], { cwd: serverRoot }),
    'Cannot refresh vescape-server release branches',
  )
  for (const ref of ['origin/dev', 'origin/main']) {
    const sha = requireOk(
      await run('git', ['rev-parse', `${ref}^{commit}`], { cwd: serverRoot }),
      `Cannot read vescape-server ${ref}`,
    )
    const ancestor = await run('git', ['merge-base', '--is-ancestor', sha, 'HEAD'], {
      cwd: serverRoot,
    })
    if (ancestor.exitCode !== 0) {
      throw new Error(`vescape-server has unpulled commits on ${ref}; pull them and try again`)
    }
  }
}

export async function contractsAlreadySynced(
  serverRoot: string,
  version: string,
  expected: ServerContractContents,
): Promise<boolean> {
  for (const file of SERVER_CONTRACT_FILES) {
    const path = join(serverRoot, SERVER_FIXTURES_DIR, version, file)
    if (!existsSync(path)) return false
    const stored = await readFile(path, 'utf8')
    if (stored.trimEnd() !== expected[file].trimEnd()) return false
  }
  return true
}

export async function readWorkingAppContracts(
  appRoot = ROOT,
): Promise<{ version: string; contracts: ServerContractContents }> {
  const pkg = JSON.parse(await readFile(join(appRoot, 'package.json'), 'utf8')) as {
    version?: unknown
  }
  if (typeof pkg.version !== 'string') throw new Error('package.json has no marketing version')
  const entries = await Promise.all(
    SERVER_CONTRACT_FILES.map(async (file) => [
      file,
      await readFile(join(appRoot, APP_CONTRACT_DIR, file), 'utf8'),
    ]),
  )
  return {
    version: pkg.version,
    contracts: Object.fromEntries(entries) as ServerContractContents,
  }
}

async function readCommittedAppContracts(
  appRoot: string,
  sourceSha: string,
  run: NonNullable<ServerContractsDependencies['run']>,
): Promise<ServerContractContents> {
  const entries = await Promise.all(
    SERVER_CONTRACT_FILES.map(async (file) => [
      file,
      requireOk(
        await run('git', ['show', `${sourceSha}:${APP_CONTRACT_DIR}/${file}`], { cwd: appRoot }),
        `Cannot read ${APP_CONTRACT_DIR}/${file} from ${sourceSha}`,
      ),
    ]),
  )
  return Object.fromEntries(entries) as ServerContractContents
}

export async function serverContractsSkipped(
  sourceSha: string,
  dependencies: ServerContractsDependencies = {},
): Promise<boolean> {
  const appRoot = dependencies.appRoot ?? ROOT
  const run = dependencies.run ?? runCommand
  const result = await run(
    'git',
    ['log', '-1', '--format=%(trailers:key=Server-Contracts,valueonly)', sourceSha],
    { cwd: appRoot },
  )
  return result.exitCode === 0 && result.stdout.trim() === 'skipped'
}

export async function checkServerContracts(
  dependencies: ServerContractsDependencies = {},
): Promise<void> {
  const appRoot = dependencies.appRoot ?? ROOT
  const serverRoot = dependencies.serverRoot ?? defaultServerRoot(appRoot)
  const run = dependencies.run ?? runCommand

  const { version, contracts } = await readWorkingAppContracts(appRoot)
  await verifyServerRepoReady(serverRoot, run)

  const versionDir = join(serverRoot, SERVER_FIXTURES_DIR, version)
  const alreadySynced = await contractsAlreadySynced(serverRoot, version, contracts)
  const existedBefore = existsSync(versionDir)

  if (!alreadySynced) {
    await mkdir(versionDir, { recursive: true })
    for (const file of SERVER_CONTRACT_FILES) {
      await writeFile(join(versionDir, file), contracts[file])
    }
  }

  try {
    requireOk(
      await run('bun', ['test', 'src/sync/releasedApps.test.ts'], {
        cwd: serverRoot,
        inherit: true,
      }),
      `vescape-server rejected sync contracts for v${version}`,
    )
  } finally {
    if (!alreadySynced) {
      if (existedBefore) {
        await run('git', ['checkout', '--', `${SERVER_FIXTURES_DIR}/${version}`], {
          cwd: serverRoot,
        })
        await run('git', ['clean', '-fd', '--', `${SERVER_FIXTURES_DIR}/${version}`], {
          cwd: serverRoot,
        })
      } else {
        await rm(versionDir, { recursive: true, force: true })
      }
    }
  }
}

export async function syncServerContracts(
  target: { marketingVersion: string; sourceSha: string },
  dependencies: ServerContractsDependencies = {},
): Promise<'skipped' | 'existing' | 'updated'> {
  const appRoot = dependencies.appRoot ?? ROOT
  const serverRoot = dependencies.serverRoot ?? defaultServerRoot(appRoot)
  const run = dependencies.run ?? runCommand

  if (await serverContractsSkipped(target.sourceSha, { appRoot, run })) {
    return 'skipped'
  }

  const expected = await readCommittedAppContracts(appRoot, target.sourceSha, run)
  if (await contractsAlreadySynced(serverRoot, target.marketingVersion, expected)) {
    return 'existing'
  }

  await verifyServerRepoReady(serverRoot, run)

  try {
    requireOk(
      await run('bun', ['run', 'app-contracts'], { cwd: serverRoot }),
      `Cannot sync app contracts in vescape-server for v${target.marketingVersion}`,
    )
    requireOk(
      await run('bun', ['test', 'src/sync/releasedApps.test.ts'], { cwd: serverRoot }),
      `vescape-server rejected sync contracts for v${target.marketingVersion}`,
    )
  } catch (error) {
    await run('git', ['checkout', '--', SERVER_FIXTURES_DIR], { cwd: serverRoot })
    await run('git', ['clean', '-fd', '--', SERVER_FIXTURES_DIR], { cwd: serverRoot })
    throw error
  }

  const changed = requireOk(
    await run('git', ['status', '--porcelain', SERVER_FIXTURES_DIR], { cwd: serverRoot }),
    'Cannot inspect vescape-server contract changes',
  )
  if (changed.trim().length === 0) return 'existing'

  requireOk(
    await run('git', ['add', SERVER_FIXTURES_DIR], { cwd: serverRoot }),
    'Cannot stage vescape-server sync contracts',
  )
  requireOk(
    await run('git', ['commit', '-m', `Add sync contracts for app ${target.marketingVersion}`], {
      cwd: serverRoot,
    }),
    'Cannot commit vescape-server sync contracts',
  )
  requireOk(
    await run('git', ['push', 'origin', 'dev'], { cwd: serverRoot }),
    'Cannot push vescape-server sync contracts to dev',
  )
  return 'updated'
}
