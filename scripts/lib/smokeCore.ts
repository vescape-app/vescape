import type { VirtualBoard } from '../virtual-board/board.ts'
import type { MetroInspector } from './metroInspector.ts'
import type { SmokeDevice } from './smokeDevice.ts'

export type Platform = 'android' | 'ios'

export interface LiveBoardState {
  phase: string
  error: string | null
  connectedBoardId: string | null
  linkIntegrity: string | null
  connectionSeq: number
  lastTelemetryAt: number | null
}

interface LiveState {
  board: LiveBoardState
}

export interface SmokeContext {
  platform: Platform
  inspector: MetroInspector
  device: SmokeDevice
  relaunch: () => Promise<void>
  boardA: VirtualBoard
  boardB: VirtualBoard
  emulated131: () => Promise<VirtualBoard>
  boardAId: string
  boardBId: string
  createdBoardIds: Set<string>
  createdAlertRules: { boardId: string; id: string }[]
}

export interface SmokeCase {
  name: string
  platform?: Platform
  description: string
  run: (ctx: SmokeContext) => Promise<string>
}

export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

export async function getLiveState(inspector: MetroInspector): Promise<LiveState> {
  return inspector.eval<LiveState>(
    `return await globalThis.expo.modules.VescapeCore.getLiveState()`,
  )
}

export async function waitForPhase(
  inspector: MetroInspector,
  predicate: (board: LiveBoardState) => boolean,
  timeoutMs = 15_000,
): Promise<LiveBoardState> {
  const deadline = Date.now() + timeoutMs
  let last = (await getLiveState(inspector)).board
  while (Date.now() < deadline) {
    if (predicate(last)) return last
    await Bun.sleep(200)
    last = (await getLiveState(inspector)).board
  }
  return last
}

const TELEMETRY_FLOW_ADVANCES = 4
const TELEMETRY_FLOW_SPAN_MS = 3_000
const TELEMETRY_FLOW_MAX_GAP_MS = 2_000

async function waitForTelemetryFlow(
  inspector: MetroInspector,
  boardId: string,
  timeoutMs = 60_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let previous: number | null = null
  let advances: number[] = []
  const samples: string[] = []
  while (Date.now() < deadline) {
    const { board } = await getLiveState(inspector)
    const own = board.connectedBoardId === boardId
    samples.push(`${board.phase}/${own ? 'own' : board.connectedBoardId}/${board.lastTelemetryAt}`)
    const at = own ? board.lastTelemetryAt : null
    const now = Date.now()
    if (at != null && previous != null && at > previous) {
      const last = advances.at(-1)
      advances = last != null && now - last > TELEMETRY_FLOW_MAX_GAP_MS ? [now] : [...advances, now]
    } else if (advances.length > 0 && now - advances.at(-1)! > TELEMETRY_FLOW_MAX_GAP_MS) {
      advances = []
    }
    if (
      advances.length >= TELEMETRY_FLOW_ADVANCES &&
      advances.at(-1)! - advances[0]! >= TELEMETRY_FLOW_SPAN_MS
    )
      return
    previous = at
    await Bun.sleep(250)
  }
  throw new Error(
    `No steady telemetry from ${boardId} within ${timeoutMs} ms; last samples ${samples.slice(-12).join(' ')}`,
  )
}

export async function ensureConnected(
  inspector: MetroInspector,
  boardId: string,
  timeoutMs = 15_000,
): Promise<LiveBoardState> {
  await inspector.eval(
    `await globalThis.expo.modules.VescapeCore.selectBoard(${JSON.stringify(boardId)}); return true;`,
    20_000,
  )
  const board = await waitForPhase(
    inspector,
    (state) => state.phase === 'connected' && state.connectedBoardId === boardId,
    timeoutMs,
  )
  assert(
    board.phase === 'connected' && board.connectedBoardId === boardId,
    `Expected connected to ${boardId}, got phase=${board.phase} board=${board.connectedBoardId} error=${board.error}`,
  )
  await waitForTelemetryFlow(inspector, boardId)
  return board
}
