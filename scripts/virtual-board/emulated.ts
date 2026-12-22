import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type {
  BackendAnswer,
  BackendEvents,
  BackendIdentity,
  BackendState,
  BackendStatus,
  BoardBackend,
} from './board.ts'
import { FIRMWARE_CACHE_DIR, buildPair, type BuiltPair } from './firmware/builder.ts'
import {
  DEFAULT_PACKAGE_ID,
  FIRMWARE,
  PACKAGES,
  firmwareEntry,
  packageEntry,
  type SourceEntry,
} from './firmware/manifest.ts'
import { FirmwareWorker, type ConfigWrite, type FirmwareExit } from './firmware/worker.ts'
import {
  COMM_CUSTOM_APP_DATA,
  COMM_FW_VERSION,
  COMM_SET_CUSTOM_CONFIG,
  REFLOAT_GET_INFO,
  REFLOAT_MAGIC,
  parseFwVersion,
  parseRefloatVersion,
} from './protocol.ts'
import type { RideModel } from './ride.ts'

const STDERR_TAIL_LINES = 5
export const MAX_PENDING_REQUESTS = 32

export type FirmwareHandle = Pick<
  FirmwareWorker,
  'set' | 'step' | 'request' | 'stop' | 'alive' | 'exited'
>

export type FirmwareLauncher = (onLog: (line: string) => void) => Promise<FirmwareHandle>

export interface EmulatedPair {
  vesc: string
  refloat: string
}

export function resolvePair(vesc: string, refloat?: string): EmulatedPair {
  const pkg = refloat
    ? (PACKAGES.find((entry) => entry.id === refloat || entry.id === `refloat-${refloat}`) ??
      packageEntry(refloat))
    : packageEntry(DEFAULT_PACKAGE_ID)
  return { vesc: firmwareEntry(vesc).id, refloat: pkg.id }
}

export function firmwareLauncher(
  pair: EmulatedPair,
  log: (line: string) => void,
  signal: AbortSignal,
) {
  let built: Promise<BuiltPair> | null = null
  return (onLog: (line: string) => void) => {
    built ??= buildPair(
      { firmware: firmwareEntry(pair.vesc), pkg: packageEntry(pair.refloat) },
      { log, signal },
    ).catch((error: unknown) => {
      built = null
      throw error
    })
    return built.then((firmware) => FirmwareWorker.start({ ...firmware, onLog }))
  }
}

export class EmulatedBackend implements BoardBackend {
  private worker: FirmwareHandle | null = null
  private events: BackendEvents | null = null
  private state: BackendState = 'stopped'
  private error: string | null = null
  private lastConfigWrite: ConfigWrite | null = null
  private ticking = false
  private owedUs = 0
  private pending = 0
  private epoch = 0
  private readonly stderr: string[] = []
  identity: BackendIdentity = { firmware: null, refloatVersion: null, pollIntervalMs: null }

  constructor(
    readonly pair: EmulatedPair,
    private readonly ride: RideModel,
    private readonly launch: FirmwareLauncher,
  ) {}

  get ready(): boolean {
    return this.state === 'running'
  }

  bind(events: BackendEvents): void {
    this.events = events
  }

  configAck(): Uint8Array {
    return Uint8Array.of(COMM_SET_CUSTOM_CONFIG)
  }

  status(): BackendStatus {
    return {
      kind: 'emulated',
      vesc: this.pair.vesc,
      refloat: this.pair.refloat,
      state: this.state,
      error: this.error,
      lastConfigWrite: this.lastConfigWrite,
    }
  }

  async answer(request: Uint8Array): Promise<BackendAnswer> {
    const worker = this.worker
    if (!worker?.alive || !this.ready) return { replies: [] }
    if (this.pending >= MAX_PENDING_REQUESTS)
      throw new Error(`firmware busy: ${MAX_PENDING_REQUESTS} requests pending, dropped one`)
    this.pending++
    try {
      const answer = await worker.request(request)
      if (answer.configWrite) this.lastConfigWrite = answer.configWrite
      return answer
    } catch {
      return { replies: [] }
    } finally {
      this.pending--
    }
  }

  tick(dtMs: number): Promise<BackendAnswer> | null {
    const worker = this.worker
    if (!worker?.alive || !this.ready) return null
    this.owedUs += Math.round(dtMs * 1000)
    if (this.ticking) return null
    const dtUs = this.owedUs
    this.owedUs = 0
    this.ticking = true
    return (async () => {
      try {
        await worker.set(this.ride.firmwareInputs())
        return { replies: await worker.step(dtUs) }
      } catch {
        return { replies: [] }
      } finally {
        this.ticking = false
      }
    })()
  }

  async revive(): Promise<void> {
    if (this.ready && this.worker?.alive) return
    const epoch = ++this.epoch
    this.state = 'stopped'
    this.stderr.length = 0
    const worker = await this.launch((line) => {
      this.stderr.push(line)
      if (this.stderr.length > STDERR_TAIL_LINES) this.stderr.shift()
    })
    if (epoch !== this.epoch) {
      await worker.stop()
      throw new Error('firmware start cancelled')
    }
    this.worker = worker
    this.error = null
    this.owedUs = 0
    void worker.exited.then((exit) => this.exited(worker, exit))
    try {
      await worker.set(this.ride.firmwareInputs())
      const [fw, info] = await Promise.all([
        worker.request(Uint8Array.of(COMM_FW_VERSION)),
        worker.request(Uint8Array.of(COMM_CUSTOM_APP_DATA, REFLOAT_MAGIC, REFLOAT_GET_INFO, 2, 0)),
      ])
      if (epoch !== this.epoch) throw new Error('firmware start cancelled')
      this.identity = {
        firmware: fw.replies[0] ? parseFwVersion(fw.replies[0]) : null,
        refloatVersion: info.replies[0] ? parseRefloatVersion(info.replies[0]) : null,
        pollIntervalMs: null,
      }
      this.state = 'running'
    } catch (error) {
      if (this.worker === worker) await this.stop()
      throw error
    }
  }

  async stop(): Promise<void> {
    this.epoch++
    const worker = this.worker
    this.worker = null
    this.state = 'stopped'
    await worker?.stop()
  }

  private exited(worker: FirmwareHandle, exit: FirmwareExit): void {
    if (worker !== this.worker || exit.reason === 'requested') return
    this.state = 'crashed'
    const cause = exit.signal ?? `exit ${exit.exitCode}`
    this.error = [`firmware ${exit.reason} (${cause})`, ...this.stderr].join('\n')
    this.events?.failed(`firmware ${exit.reason} (${cause})`)
  }
}

export interface CatalogEntry {
  id: string
  vendor: string
  repo: string
  ref: string
  builds: { commit: string; dir: string }[]
}

export interface FirmwareCatalog {
  cacheDir: string
  firmware: CatalogEntry[]
  packages: CatalogEntry[]
}

export async function firmwareCatalog(cacheDir = FIRMWARE_CACHE_DIR): Promise<FirmwareCatalog> {
  const buildDir = join(cacheDir, 'build')
  const dirs = existsSync(buildDir) ? await readdir(buildDir) : []
  const describe = async (kind: 'vfw' | 'pkg', entry: SourceEntry): Promise<CatalogEntry> => {
    const prefix = `${kind}-${entry.id.replace(/[^\w.-]/g, '_')}-`
    const builds = await Promise.all(
      dirs
        .filter((dir) => dir.startsWith(prefix) && !dir.includes('.tmp-'))
        .map(async (dir) => {
          const meta = join(buildDir, dir, 'meta.json')
          if (!existsSync(meta)) return null
          const { commit } = JSON.parse(await readFile(meta, 'utf8')) as { commit: string }
          return { commit, dir }
        }),
    )
    return {
      id: entry.id,
      vendor: entry.vendor,
      repo: entry.repo.url,
      ref: Object.values(entry.ref)[0] as string,
      builds: builds.filter((build) => build != null),
    }
  }
  return {
    cacheDir,
    firmware: await Promise.all(FIRMWARE.map((entry) => describe('vfw', entry))),
    packages: await Promise.all(PACKAGES.map((entry) => describe('pkg', entry))),
  }
}
