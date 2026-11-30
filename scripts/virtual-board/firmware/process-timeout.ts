const GROUP_POLL_MS = 50
const DESCENDANT_POLL_MS = 500
const LEFTOVER_GRACE_MS = 10_000

export type ProcessGroupEnd = 'exited' | 'timedOut' | 'aborted'

export interface ProcessGroupLimits {
  timeoutMs?: number
  signal?: AbortSignal
  trackDescendants?: boolean
}

export async function waitForProcessGroup(
  processGroup: Pick<Bun.Subprocess, 'pid' | 'exited'>,
  { timeoutMs, signal, trackDescendants = false }: ProcessGroupLimits,
): Promise<ProcessGroupEnd> {
  const groups = new Set([processGroup.pid])
  let end: ProcessGroupEnd = 'exited'
  const kill = (reason: ProcessGroupEnd) => {
    if (end !== 'exited') return
    end = reason
    for (const group of groups) signalProcessGroup(group, 'SIGKILL')
  }
  const timer = timeoutMs == null ? undefined : setTimeout(() => kill('timedOut'), timeoutMs)
  const onAbort = () => kill('aborted')
  if (signal?.aborted) onAbort()
  else signal?.addEventListener('abort', onAbort, { once: true })
  let running = true
  const tracking = trackDescendants
    ? (async () => {
        while (running) {
          for (const group of await descendantGroups(processGroup.pid)) {
            groups.add(group)
            if (end !== 'exited') signalProcessGroup(group, 'SIGKILL')
          }
          await Bun.sleep(DESCENDANT_POLL_MS)
        }
      })()
    : Promise.resolve()
  try {
    await processGroup.exited
    running = false
    await tracking
    const graceMs = end === 'exited' ? LEFTOVER_GRACE_MS : 0
    await Promise.all([...groups].map((group) => reapProcessGroup(group, graceMs)))
    return end
  } finally {
    running = false
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

export function signalProcessGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-pid, signal)
    return true
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    if (code === 'EPERM') return true
    if (code !== 'ESRCH') throw error
    return false
  }
}

async function reapProcessGroup(pid: number, graceMs: number): Promise<void> {
  const killAtMs = performance.now() + graceMs
  while (performance.now() < killAtMs) {
    if (!signalProcessGroup(pid, 0)) return
    await Bun.sleep(GROUP_POLL_MS)
  }
  if (!signalProcessGroup(pid, 'SIGKILL')) return
  while (signalProcessGroup(pid, 0)) await Bun.sleep(GROUP_POLL_MS)
}

async function descendantGroups(rootPid: number): Promise<number[]> {
  const ps = Bun.spawn(['ps', '-axo', 'pid=,ppid=,pgid='], { stdout: 'pipe', stderr: 'ignore' })
  const rows = (await new Response(ps.stdout).text())
    .trim()
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number))
  const children = new Map<number, number[]>()
  const groupOf = new Map<number, number>()
  for (const [pid, ppid, pgid] of rows) {
    groupOf.set(pid!, pgid!)
    children.set(ppid!, [...(children.get(ppid!) ?? []), pid!])
  }
  const ownGroup = groupOf.get(process.pid)
  const groups = new Set<number>()
  const pending = [...(children.get(rootPid) ?? [])]
  while (pending.length > 0) {
    const pid = pending.pop()!
    const group = groupOf.get(pid)
    if (group != null && group > 1 && group !== ownGroup) groups.add(group)
    pending.push(...(children.get(pid) ?? []))
  }
  return [...groups]
}
