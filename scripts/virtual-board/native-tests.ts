import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { join } from 'node:path'

import { waitForProcessGroup } from './firmware/process-timeout.ts'

export const ROOT = join(import.meta.dir, '../..')
export const ANDROID_DIR = join(ROOT, 'android')

export async function requireNativeTestHost(suite: string): Promise<void> {
  if (process.platform !== 'darwin') {
    throw new Error(`${suite} require macOS to compile and run the C firmware`)
  }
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
  try {
    const native = Bun.spawn([...command], {
      cwd,
      detached: true,
      env: { ...process.env, NODE_BINARY: Bun.which('node') ?? 'node', ...env },
      stdout: 'inherit',
      stderr: 'inherit',
    })
    if (await waitForProcessGroup(native, timeoutMs)) {
      console.error(`${platform} test command exceeded its ${timeoutMs} ms timeout`)
    } else {
      if (native.exitCode === 0) return true
      console.error(`${platform} test command exited with ${native.signalCode ?? native.exitCode}`)
    }
  } catch (error) {
    console.error(`Could not run ${platform} ${suite}:`, error)
  }
  return false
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
