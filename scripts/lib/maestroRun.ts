import { readdirSync, statSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { CommandFailed, ROOT } from './captureDriver.ts'

export interface MaestroLimits {
  stallMs: number
  deadlineMs: number
  shutdownGraceMs: number
}

export function maestroLimits(flowCount: number, ci = Boolean(process.env.CI)): MaestroLimits {
  return ci
    ? { stallMs: 5 * 60_000, deadlineMs: 25 * 60_000, shutdownGraceMs: 60_000 }
    : { stallMs: 2 * 60_000, deadlineMs: flowCount * 5 * 60_000, shutdownGraceMs: 15_000 }
}

export function maestroDebugDir(name: string): string {
  return join(homedir(), '.maestro', 'tests', `${name}-${Date.now()}`)
}

function debugFiles(debug: string, suffix: string): string[] {
  try {
    return readdirSync(debug, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith(suffix))
      .map((file) => join(debug, file))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

export async function runMaestro(
  command: string[],
  debug: string,
  limits: MaestroLimits,
  reportPassed: (path: string) => boolean = () => false,
): Promise<void> {
  const proc = Bun.spawn(command, {
    cwd: ROOT,
    stdout: 'inherit',
    stderr: 'inherit',
    detached: true,
  })
  const stop = () => {
    try {
      process.kill(-proc.pid, 'SIGKILL')
    } catch {
      proc.kill('SIGKILL')
    }
  }
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
  for (const signal of signals) process.once(signal, stop)
  const startedAtMs = Date.now()
  let passedAtMs: number | undefined
  let stopReason: string | undefined
  const check = () => {
    const nowMs = Date.now()
    if (passedAtMs === undefined && debugFiles(debug, 'commands.json').some(reportPassed))
      passedAtMs = nowMs
    if (passedAtMs !== undefined) {
      if (nowMs - passedAtMs <= limits.shutdownGraceMs) return
      stopReason = 'All commands passed; stopping stalled Maestro shutdown'
    } else {
      const activeAtMs = Math.max(
        startedAtMs,
        ...debugFiles(debug, '.log').map((path) => statSync(path).mtimeMs),
      )
      if (nowMs - activeAtMs > limits.stallMs)
        stopReason = `Maestro made no progress for ${Math.round(limits.stallMs / 1000)}s; stopping it`
      else if (nowMs - startedAtMs > limits.deadlineMs)
        stopReason = `Maestro ran past its ${Math.round(limits.deadlineMs / 60_000)} min limit; stopping it`
      else return
    }
    clearInterval(timer)
    console.warn(`› ${stopReason}. Logs: ${debug}`)
    stop()
  }
  const timer = setInterval(check, Math.min(1000, limits.stallMs))
  try {
    const code = await proc.exited
    const passed = passedAtMs !== undefined && stopReason !== undefined
    if (code !== 0 && !passed) throw new CommandFailed(code || 1, command)
  } finally {
    clearInterval(timer)
    for (const signal of signals) process.removeListener(signal, stop)
    stop()
  }
}
