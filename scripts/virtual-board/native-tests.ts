import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { constants as osConstants } from 'node:os'
import { join } from 'node:path'

import { signalProcessGroup, waitForProcessGroup } from './firmware/process-timeout.ts'
import { type VirtualHubServer, startServer } from './server.ts'

export const ROOT = join(import.meta.dir, '../..')
export const ANDROID_DIR = join(ROOT, 'android')
const DEFAULT_HUB_SETUP_TIMEOUT_MS = 5 * 60_000
const NATIVE_INTERRUPT_GRACE_MS = 15_000

export class RunStopped extends Error {}

export class Cancelled extends RunStopped {
  constructor(readonly signal: NodeJS.Signals) {
    super(`Cancelled by ${signal}`)
  }
}

class HubSetupTimedOut extends RunStopped {}

let cancelledBy: NodeJS.Signals | null = null
const cancelListeners = new Set<(signal: NodeJS.Signals) => void>()

export function throwIfCancelled(): void {
  if (cancelledBy) throw new Cancelled(cancelledBy)
}

function onCancel(listener: (signal: NodeJS.Signals) => void): () => void {
  cancelListeners.add(listener)
  return () => cancelListeners.delete(listener)
}

function cancel(signal: NodeJS.Signals): void {
  if (cancelledBy) {
    console.error(`${signal} again, exiting without cleanup`)
    process.exit(128 + osConstants.signals[signal])
  }
  cancelledBy = signal
  console.error(`${signal}: stopping the native tests and cleaning up`)
  for (const listener of cancelListeners) listener(signal)
}

export async function runSuite(run: () => Promise<void>): Promise<never> {
  process.on('SIGINT', cancel)
  process.on('SIGTERM', cancel)
  try {
    await run()
  } catch (error) {
    if (!(error instanceof Cancelled)) {
      console.error(error)
      process.exitCode = 1
    }
  }
  process.exit(cancelledBy ? 128 + osConstants.signals[cancelledBy] : process.exitCode)
}

export function hubSetupTimeoutMs(): number {
  return timeoutFromEnv('VIRTUAL_HUB_SETUP_TIMEOUT_MS', DEFAULT_HUB_SETUP_TIMEOUT_MS)
}

export function startTestHub(): Promise<VirtualHubServer> {
  throwIfCancelled()
  return startServer({
    port: 0,
    lan: false,
    recording: 'replay-thor301',
    seed: 1,
    initial: null,
    log: () => {},
  })
}

export async function hubSetup<T>(
  label: string,
  timeoutMs: number,
  hub: VirtualHubServer,
  work: () => Promise<T>,
): Promise<T> {
  throwIfCancelled()
  const pending = work()
  let timer: ReturnType<typeof setTimeout> | undefined
  let removeListener = () => {}
  const stopped = new Promise<RunStopped>((resolve) => {
    timer = setTimeout(
      () =>
        resolve(new HubSetupTimedOut(`${label} exceeded its ${timeoutMs} ms Hub setup timeout`)),
      timeoutMs,
    )
    removeListener = onCancel((signal) => resolve(new Cancelled(signal)))
  })
  try {
    const first = await Promise.race([
      pending.then((value) => ({ value })),
      stopped.then((error) => ({ error })),
    ])
    if ('value' in first) return first.value
    await hub.stop()
    // intentional-suppression: the stop reason is thrown next; the setup error after teardown is noise.
    await pending.catch(() => {})
    throw first.error
  } finally {
    clearTimeout(timer)
    removeListener()
  }
}

export async function requireNativeTestHost(
  suite: string,
  { ios = true, android = true }: { ios?: boolean; android?: boolean } = {},
): Promise<void> {
  if (process.platform !== 'darwin' && process.platform !== 'linux') {
    throw new Error(`${suite} require macOS or Linux to compile and run the C firmware`)
  }
  if (ios && process.platform !== 'darwin') {
    throw new Error(`${suite} for iOS require macOS`)
  }
  if (!android) return
  try {
    await access(join(ANDROID_DIR, 'gradlew'), constants.X_OK)
  } catch {
    throw new Error(
      `${suite} need an executable android/gradlew. Run bun x expo prebuild --platform android --no-install`,
    )
  }
}

export function timeoutFromEnv(name: string, fallbackMs: number): number {
  const timeoutMs = Number(process.env[name] ?? fallbackMs)
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647) {
    throw new Error(`${name} must be a positive integer up to 2147483647`)
  }
  return timeoutMs
}

export interface NativeTestRun {
  platform: string
  suite: string
  cwd: string
  command: readonly string[]
  env: Record<string, string>
  timeoutMs: number
}

export async function runNativeTests({
  platform,
  suite,
  cwd,
  command,
  env,
  timeoutMs,
}: NativeTestRun): Promise<boolean> {
  throwIfCancelled()
  let passed = false
  try {
    const native = Bun.spawn([...command], {
      cwd,
      detached: true,
      env: { ...process.env, NODE_BINARY: Bun.which('node') ?? 'node', ...env },
      stdout: 'inherit',
      stderr: 'inherit',
    })
    const removeListener = onCancel(() => interruptProcessGroup(native.pid))
    try {
      if (
        (await waitForProcessGroup(native, { timeoutMs, trackDescendants: true })) === 'timedOut'
      ) {
        console.error(`${platform} test command exceeded its ${timeoutMs} ms timeout`)
      } else if (native.exitCode === 0) {
        passed = true
      } else {
        console.error(
          `${platform} test command exited with ${native.signalCode ?? native.exitCode}`,
        )
      }
    } finally {
      removeListener()
    }
  } catch (error) {
    console.error(`Could not run ${platform} ${suite}:`, error)
  }
  throwIfCancelled()
  return passed
}

function interruptProcessGroup(pid: number): void {
  signalProcessGroup(pid, 'SIGINT')
  setTimeout(() => signalProcessGroup(pid, 'SIGKILL'), NATIVE_INTERRUPT_GRACE_MS).unref()
}

export async function resultSeconds(path: string): Promise<number | null> {
  const file = Bun.file(path)
  const raw = (await file.exists()) ? (await file.text()).trim() : ''
  const seconds = raw === '' ? Number.NaN : Number(raw)
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null
}

export function resultCell(seconds: number | null): string {
  return seconds == null ? 'FAIL' : `PASS (${seconds.toFixed(3)} s)`
}

export function elapsedSeconds(startedAtMs: number): string {
  return ((performance.now() - startedAtMs) / 1000).toFixed(3)
}
