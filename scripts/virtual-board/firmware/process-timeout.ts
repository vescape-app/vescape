export async function waitForProcessGroup(
  processGroup: Pick<Bun.Subprocess, 'pid' | 'exited'>,
  timeoutMs: number,
): Promise<boolean> {
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    try {
      process.kill(-processGroup.pid, 'SIGKILL')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
    }
  }, timeoutMs)
  try {
    await processGroup.exited
    return timedOut
  } finally {
    clearTimeout(timer)
  }
}
