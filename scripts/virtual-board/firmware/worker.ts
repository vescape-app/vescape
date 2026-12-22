import type { Subprocess } from 'bun'
import { join } from 'node:path'

import type { BuiltFirmware, BuiltPackage } from './builder.ts'
import type { FirmwareInputs } from './inputs.ts'

const WORKER_MAIN = join(import.meta.dir, 'workerMain.ts')
const STOP_TIMEOUT_MS = 2000
const START_TIMEOUT_MS = 10_000
const REQUEST_TIMEOUT_MS = 10_000
const STDERR_TAIL_LINES = 40

export interface WorkerConfig {
  firmwareLibrary: string
  packageLibrary: string
  major: number
  minor: number
  testVersion: number
}

export type WorkerRequest =
  | { id: number; op: 'set'; inputs: FirmwareInputs }
  | { id: number; op: 'step'; dtUs: number }
  | { id: number; op: 'request'; payload: Uint8Array }
  | { id: number; op: 'motorCurrent' }
  | { id: number; op: 'stop' }

export type ConfigWrite = 'accepted' | 'rejected' | 'truncated'

export interface FirmwareResponse {
  replies: Uint8Array[]
  configWrite: ConfigWrite | null
}

export type WorkerMessage =
  | { type: 'ready'; slots: number; threads: number }
  | { type: 'failed'; reason: string }
  | {
      type: 'result'
      id: number
      replies?: Uint8Array[]
      configWrite?: ConfigWrite | null
      value?: number
    }

export interface FirmwareWorkerOptions {
  firmware: Pick<BuiltFirmware, 'library' | 'major' | 'minor' | 'testVersion'>
  pkg: Pick<BuiltPackage, 'library'>
  onLog?: (line: string) => void
  startTimeoutMs?: number
  requestTimeoutMs?: number
}

export type FirmwareExitReason = 'requested' | 'crashed' | 'timeout'

export interface FirmwareExit {
  exitCode: number | null
  signal: string | null
  reason: FirmwareExitReason
}

export class FirmwareCrashedError extends Error {
  constructor(
    readonly exit: FirmwareExit,
    readonly stderr: string,
  ) {
    super(
      `Firmware worker ${exit.reason === 'timeout' ? 'timed out' : 'died'} (${exit.signal ?? `exit ${exit.exitCode}`})${stderr ? `:\n${stderr}` : ''}`,
    )
    this.name = 'FirmwareCrashedError'
  }
}

interface Pending {
  resolve: (message: Extract<WorkerMessage, { type: 'result' }>) => void
  reject: (error: Error) => void
}

export class FirmwareWorker {
  readonly exited: Promise<FirmwareExit>
  private readonly pending = new Map<number, Pending>()
  private readonly stderrTail: string[] = []
  private nextId = 1
  private stopping = false
  private timedOut = false
  private readonly requestTimeoutMs: number
  private dead: FirmwareCrashedError | null = null
  private proc: Subprocess<'ignore', 'inherit', 'pipe'>
  private ready: PromiseWithResolvers<{ slots: number; threads: number }> = Promise.withResolvers()
  slots = 0
  threads = 0

  private constructor(options: FirmwareWorkerOptions) {
    this.requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS
    const config: WorkerConfig = {
      firmwareLibrary: options.firmware.library,
      packageLibrary: options.pkg.library,
      major: options.firmware.major,
      minor: options.firmware.minor,
      testVersion: options.firmware.testVersion,
    }
    this.proc = Bun.spawn([process.execPath, WORKER_MAIN, JSON.stringify(config)], {
      stdin: 'ignore',
      stdout: 'inherit',
      stderr: 'pipe',
      serialization: 'advanced',
      ipc: (message: WorkerMessage) => this.receive(message),
    })
    const stderrDone = this.readStderr(options.onLog)
    this.exited = this.proc.exited.then(async (exitCode) => {
      await Promise.allSettled([stderrDone])
      const exit: FirmwareExit = {
        exitCode: this.proc.signalCode ? null : exitCode,
        signal: this.proc.signalCode === null ? null : String(this.proc.signalCode),
        reason: this.timedOut ? 'timeout' : this.stopping ? 'requested' : 'crashed',
      }
      this.dead = new FirmwareCrashedError(exit, this.stderrTail.join('\n'))
      this.ready.reject(this.dead)
      for (const pending of this.pending.values()) pending.reject(this.dead)
      this.pending.clear()
      return exit
    })
  }

  static async start(options: FirmwareWorkerOptions): Promise<FirmwareWorker> {
    const worker = new FirmwareWorker(options)
    const timer = setTimeout(() => worker.timeout(), options.startTimeoutMs ?? START_TIMEOUT_MS)
    const { slots, threads } = await worker.ready.promise.finally(() => clearTimeout(timer))
    worker.slots = slots
    worker.threads = threads
    return worker
  }

  get alive(): boolean {
    return this.dead == null
  }

  async set(inputs: FirmwareInputs): Promise<void> {
    await this.call({ op: 'set', inputs })
  }

  async step(dtUs: number): Promise<Uint8Array[]> {
    return (await this.call({ op: 'step', dtUs })).replies ?? []
  }

  async request(payload: Uint8Array): Promise<FirmwareResponse> {
    const result = await this.call({ op: 'request', payload })
    return { replies: result.replies ?? [], configWrite: result.configWrite ?? null }
  }

  async motorCurrentRequest(): Promise<number> {
    return (await this.call({ op: 'motorCurrent' })).value ?? 0
  }

  async stop(): Promise<FirmwareExit> {
    if (this.dead) return this.exited
    this.stopping = true
    const timer = setTimeout(() => this.proc.kill('SIGKILL'), STOP_TIMEOUT_MS)
    this.proc.send({ op: 'stop', id: 0 } satisfies WorkerRequest)
    const exit = await this.exited
    clearTimeout(timer)
    return exit
  }

  private call(
    request: DistributiveOmit<WorkerRequest, 'id'>,
  ): Promise<Extract<WorkerMessage, { type: 'result' }>> {
    if (this.dead) return Promise.reject(this.dead)
    const id = this.nextId++
    const timer = setTimeout(() => this.timeout(), this.requestTimeoutMs)
    return new Promise<Extract<WorkerMessage, { type: 'result' }>>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.proc.send({ ...request, id })
    }).finally(() => clearTimeout(timer))
  }

  private timeout(): void {
    if (this.dead) return
    this.timedOut = true
    this.proc.kill('SIGKILL')
  }

  private receive(message: WorkerMessage): void {
    switch (message.type) {
      case 'ready':
        this.ready.resolve(message)
        return
      case 'failed':
        this.stderrTail.push(message.reason)
        return
      case 'result': {
        const pending = this.pending.get(message.id)
        this.pending.delete(message.id)
        pending?.resolve(message)
      }
    }
  }

  private async readStderr(onLog: ((line: string) => void) | undefined): Promise<void> {
    const decoder = new TextDecoder()
    let partial = ''
    const push = (line: string) => {
      this.stderrTail.push(line)
      if (this.stderrTail.length > STDERR_TAIL_LINES) this.stderrTail.shift()
      if (onLog) queueMicrotask(() => onLog(line))
    }
    for await (const chunk of this.proc.stderr) {
      const lines = (partial + decoder.decode(chunk, { stream: true })).split('\n')
      partial = lines.pop() ?? ''
      for (const line of lines) push(line)
    }
    if (partial) push(partial)
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
