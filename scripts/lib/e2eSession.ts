import { join } from 'path'
import { openSync, closeSync } from 'fs'
import { adb, removeReversePorts } from './androidUiE2e.ts'
import { listAdbDevices } from './devices.ts'

export interface SessionIO {
  devices: () => { serial: string }[]
  adb: typeof adb
}
const defaultIO: SessionIO = { devices: listAdbDevices, adb }
export const hostOnlySessionIO: SessionIO = { devices: () => [], adb }

const ROOT = join(import.meta.dir, '../..')

export async function withE2eSession<T>(
  action: (session: E2eSession) => Promise<T>,
  env: NodeJS.ProcessEnv = process.env,
  io: SessionIO = defaultIO,
): Promise<T> {
  const session = new E2eSession(env, io)
  const interrupt = () => session.abort.abort(new Error('E2E interrupted'))
  process.on('SIGINT', interrupt)
  process.on('SIGTERM', interrupt)
  process.on('SIGHUP', interrupt)
  try {
    return await action(session)
  } finally {
    try {
      await session.close()
    } finally {
      process.off('SIGINT', interrupt)
      process.off('SIGTERM', interrupt)
      process.off('SIGHUP', interrupt)
    }
  }
}

export class E2eSession {
  readonly abort = new AbortController()
  readonly env: NodeJS.ProcessEnv
  private children: Bun.Subprocess[] = []
  private ports: number[] = []

  constructor(
    env: NodeJS.ProcessEnv,
    private io: SessionIO = defaultIO,
  ) {
    this.env = { ...env }
    for (const flag of ['E2E', 'SMOKE', 'PREVIEW', 'SCREENSHOTS'])
      this.env[`EXPO_PUBLIC_${flag}`] = '0'
    this.env.REACT_NATIVE_PACKAGER_HOSTNAME = '127.0.0.1'
    this.env.EXPO_NO_DOTENV = '1'
    this.env.SENTRY_DISABLE_AUTO_UPLOAD = 'true'
  }

  async port(): Promise<number> {
    const mappings = await Promise.all(
      this.io
        .devices()
        .map(async (device) =>
          new TextDecoder().decode(await this.io.adb(device.serial, 'reverse', '--list')),
        ),
    )
    const occupied = new Set(
      mappings.flatMap((listing) => listing.split('\n').map((line) => line.trim().split(/\s+/)[1])),
    )
    for (let attempt = 0; attempt < 100; attempt++) {
      const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() })
      const port = server.port!
      await server.stop(true)
      if (occupied.has(`tcp:${port}`) || this.ports.includes(port)) continue
      this.ports.push(port)
      return port
    }
    throw new Error('Could not allocate an unused E2E port on the host and devices')
  }

  start(command: string[], log?: string): Bun.Subprocess {
    this.abort.signal.throwIfAborted()
    console.log(`\n> ${command.join(' ')}\n`)
    const fd = log ? openSync(log, 'w') : undefined
    const child = Bun.spawn(command, {
      cwd: ROOT,
      env: this.env,
      stdin: 'inherit',
      stdout: fd ?? 'inherit',
      stderr: fd ?? 'inherit',
      detached: true,
    })
    if (fd !== undefined) closeSync(fd)
    this.children.push(child)
    return child
  }

  async ready(url: string, child: Bun.Subprocess, timeoutMs = 90_000): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      this.abort.signal.throwIfAborted()
      if (child.exitCode !== null || child.signalCode !== null)
        throw new Error(`Server exited before ready: ${url}`)
      // intentional-suppression: connection failures are expected during startup; child exit and the deadline fail the run.
      const ready = await fetch(url, {
        signal: AbortSignal.any([this.abort.signal, AbortSignal.timeout(2000)]),
      })
        .then((response) => response.ok)
        .catch(() => false)
      if (ready) return
      await Bun.sleep(300)
    }
    throw new Error(`Server did not become ready: ${url}`)
  }

  async run(command: string[], timeoutMs = 30 * 60_000): Promise<void> {
    const child = this.start(command)
    const signal = AbortSignal.any([this.abort.signal, AbortSignal.timeout(timeoutMs)])
    let onAbort: () => void = () => {}
    try {
      const code = await Promise.race([
        child.exited,
        new Promise<never>((_, reject) => {
          onAbort = () => reject(signal.reason as Error)
          signal.addEventListener('abort', onAbort, { once: true })
          if (signal.aborted) onAbort()
        }),
      ])
      if (code !== 0) throw new Error(`Command exited ${code}: ${command.join(' ')}`)
    } finally {
      signal.removeEventListener('abort', onAbort)
      if (signal.aborted) await this.stop(child)
    }
  }

  private async stop(child: Bun.Subprocess): Promise<void> {
    const signalGroup = (signal: NodeJS.Signals | 0) => {
      try {
        process.kill(-child.pid, signal)
        return true
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false
        throw error
      }
    }
    try {
      if (!signalGroup('SIGTERM')) return
      const deadline = Date.now() + 5000
      await Promise.race([child.exited, Bun.sleep(5000)])
      while (signalGroup(0) && Date.now() < deadline) await Bun.sleep(100)
      signalGroup('SIGKILL')
      await child.exited
    } catch (error) {
      console.warn('E2E process cleanup failed:', error)
    }
  }

  async close(): Promise<void> {
    for (const child of this.children.slice().reverse()) await this.stop(child)
    const results = await Promise.allSettled(
      this.io.devices().map((device) => removeReversePorts(device.serial, this.ports, this.io.adb)),
    )
    const failures = results.filter((result) => result.status === 'rejected')
    if (failures.length)
      throw new AggregateError(
        failures.map((result) => result.reason),
        'E2E tunnel cleanup failed',
      )
  }
}
