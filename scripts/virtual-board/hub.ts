import {
  FixtureBackend,
  VirtualBoard,
  parseTopology,
  profileTopology,
  seededRandom,
  topologyLabel,
  type BoardBackend,
  type Topology,
  type WithdrawReason,
} from './board.ts'
import {
  EmulatedBackend,
  firmwareLauncher,
  resolvePair,
  type EmulatedPair,
  type FirmwareLauncher,
} from './emulated.ts'
import { loadRecording, type BoardProfile } from './profile.ts'
import { RideModel } from './ride.ts'

export const BOARD_ID_PREFIX = 'vb:'

export interface HubBoard {
  id: string
  name: string
  rssi: number
  powered: boolean
  topology: string
  backend: 'fixture' | 'emulated'
  firmware: string | null
  refloatVersion: string | null
}

export type HubMessage =
  | { type: 'boards'; boards: HubBoard[] }
  | { type: 'advertise'; board: HubBoard }
  | { type: 'withdraw'; id: string; reason: WithdrawReason }

export interface BoardSpec {
  name?: string
  recording?: string
  vesc?: string
  refloat?: string
  topology?: string
  powered?: boolean
  rssi?: number
}

export class BoardSpecError extends Error {}

export interface HubOptions {
  recording: string
  seed?: number
  loadProfile?: (name: string) => Promise<BoardProfile>
  launcher?: (pair: EmulatedPair) => FirmwareLauncher
  log?: (line: string) => void
}

export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'board'
  )
}

export function boardId(idOrSlug: string): string {
  return idOrSlug.startsWith(BOARD_ID_PREFIX) ? idOrSlug : `${BOARD_ID_PREFIX}${idOrSlug}`
}

export class VirtualHub {
  private readonly boards = new Map<string, VirtualBoard>()
  private readonly starting = new Set<VirtualBoard>()
  private closed = false
  private readonly builds = new AbortController()
  private readonly listeners = new Set<(message: HubMessage) => void>()
  private readonly loadProfile: (name: string) => Promise<BoardProfile>
  private readonly launcher: (pair: EmulatedPair) => FirmwareLauncher
  private readonly log: (line: string) => void
  private created = 0

  constructor(private readonly options: HubOptions) {
    this.log = options.log ?? (() => {})
    this.loadProfile = options.loadProfile ?? ((name) => loadRecording(name))
    this.launcher =
      options.launcher ?? ((pair) => firmwareLauncher(pair, this.log, this.builds.signal))
  }

  list(): VirtualBoard[] {
    return [...this.boards.values()]
  }

  get(idOrSlug: string | null | undefined): VirtualBoard | undefined {
    if (idOrSlug == null || idOrSlug === '') return this.boards.values().next().value
    return this.boards.get(boardId(idOrSlug))
  }

  describe(board: VirtualBoard): HubBoard {
    const { firmware, refloatVersion } = board.backend.identity
    return {
      id: board.id,
      name: board.name,
      rssi: board.rssi,
      powered: board.powered,
      topology: topologyLabel(board.topology),
      backend: board.backend.status().kind,
      firmware,
      refloatVersion,
    }
  }

  snapshot(): HubMessage[] {
    return [
      { type: 'boards', boards: this.list().map((board) => this.describe(board)) },
      ...this.list()
        .filter((board) => board.visible)
        .map((board): HubMessage => ({ type: 'advertise', board: this.describe(board) })),
    ]
  }

  subscribe(listener: (message: HubMessage) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async create(spec: BoardSpec): Promise<VirtualBoard> {
    if (spec.vesc && spec.recording)
      throw new BoardSpecError('pick a recording or a VESC firmware, not both')
    if (spec.refloat && !spec.vesc) throw new BoardSpecError('refloat needs vesc')
    let topology: Topology | null = null
    let pair: EmulatedPair | null = null
    try {
      topology = spec.topology ? parseTopology(spec.topology) : null
      pair = spec.vesc ? resolvePair(spec.vesc, spec.refloat) : null
    } catch (error) {
      throw new BoardSpecError(error instanceof Error ? error.message : String(error))
    }
    const recording = spec.recording ?? this.options.recording
    let profile: BoardProfile
    try {
      profile = await this.loadProfile(recording)
    } catch (error) {
      throw new BoardSpecError(error instanceof Error ? error.message : String(error))
    }
    const index = this.created++
    const random = seededRandom((this.options.seed ?? 1) + index)
    const ride = new RideModel(profile, random)
    const backend: BoardBackend = pair
      ? new EmulatedBackend(pair, ride, this.launcher(pair))
      : new FixtureBackend(profile, ride)
    const name =
      spec.name?.trim() ||
      (pair
        ? `VESC ${pair.vesc} × ${pair.refloat.replace(/^refloat-/, 'Refloat ')}`
        : `Virtual ${profile.hardware.deviceName}`)
    const board = new VirtualBoard({
      id: this.uniqueId(name),
      name,
      topology: topology ?? (pair ? { kind: 'direct' } : profileTopology(profile)),
      backend,
      ride,
      rssi: spec.rssi,
      random,
    })
    if (this.closed) throw new Error('the hub is shutting down')
    this.starting.add(board)
    try {
      if (spec.powered ?? true) await board.setPowered(true)
    } catch (error) {
      await board.close()
      throw error
    } finally {
      this.starting.delete(board)
    }
    if (this.closed) {
      await board.close()
      throw new Error('the hub is shutting down')
    }
    this.boards.set(board.id, board)
    board.onVisibility((visible) =>
      this.emit(
        visible
          ? { type: 'advertise', board: this.describe(board) }
          : { type: 'withdraw', id: board.id, reason: board.withdrawReason() },
      ),
    )
    if (board.visible) this.emit({ type: 'advertise', board: this.describe(board) })
    this.emitBoards()
    return board
  }

  async remove(idOrSlug: string): Promise<boolean> {
    const board = this.boards.get(boardId(idOrSlug))
    if (!board) return false
    this.boards.delete(board.id)
    this.emit({ type: 'withdraw', id: board.id, reason: 'removed' })
    this.emitBoards()
    await board.close()
    return true
  }

  async power(board: VirtualBoard, powered: boolean): Promise<void> {
    try {
      await board.setPowered(powered)
    } finally {
      if (this.boards.get(board.id) === board) this.emitBoards()
    }
  }

  tick(dtMs: number): void {
    for (const board of this.boards.values()) board.tick(dtMs)
  }

  async close(): Promise<void> {
    this.closed = true
    this.builds.abort(new Error('the hub is shutting down'))
    const boards = [...this.list(), ...this.starting]
    this.boards.clear()
    await Promise.all(boards.map((board) => board.close()))
  }

  private uniqueId(name: string): string {
    const slug = slugify(name)
    const taken = new Set([...this.boards.keys(), ...[...this.starting].map((board) => board.id)])
    let id = boardId(slug)
    for (let n = 2; taken.has(id); n++) id = boardId(`${slug}-${n}`)
    return id
  }

  private emitBoards(): void {
    this.emit({ type: 'boards', boards: this.list().map((board) => this.describe(board)) })
  }

  private emit(message: HubMessage): void {
    for (const listener of this.listeners) listener(message)
  }
}
