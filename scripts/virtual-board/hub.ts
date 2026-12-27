import {
  BATTERY_ID_PREFIX,
  MAX_SSBMS_CELLS,
  VirtualBattery,
  type BatterySpec,
  type FollowedBoard,
  type HubBattery,
} from './battery.ts'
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
import { VirtualWorld, type WorldControl, type WorldMessage } from './world.ts'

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
  | { type: 'batteries'; batteries: HubBattery[] }
  | { type: 'advertise'; battery: HubBattery }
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

export class SpecError extends Error {}

export interface HubOptions {
  recording: string
  seed?: number
  loadProfile?: (name: string) => Promise<BoardProfile>
  launcher?: (pair: EmulatedPair) => FirmwareLauncher
  log?: (line: string) => void
}

export function slugify(name: string, fallback = 'board'): string {
  return (
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || fallback
  )
}

export function boardId(idOrSlug: string): string {
  return idOrSlug.startsWith(BOARD_ID_PREFIX) ? idOrSlug : `${BOARD_ID_PREFIX}${idOrSlug}`
}

export function batteryId(idOrSlug: string): string {
  return idOrSlug.startsWith(BATTERY_ID_PREFIX) ? idOrSlug : `${BATTERY_ID_PREFIX}${idOrSlug}`
}

function freeId(
  taken: (id: string) => boolean,
  idFor: (slug: string) => string,
  slug: string,
): string {
  let id = idFor(slug)
  for (let n = 2; taken(id); n++) id = idFor(`${slug}-${n}`)
  return id
}

function followed(board: VirtualBoard): FollowedBoard {
  return { id: board.id, cellVoltages: () => board.ride.cellVoltages() }
}

export class VirtualHub {
  readonly world: VirtualWorld
  private readonly batteries = new Map<string, VirtualBattery>()
  private readonly boards = new Map<string, VirtualBoard>()
  private readonly starting = new Set<VirtualBoard>()
  private closed = false
  private readonly builds = new AbortController()
  private readonly listeners = new Set<(message: HubMessage) => void>()
  private readonly loadProfile: (name: string) => Promise<BoardProfile>
  private readonly launcher: (pair: EmulatedPair) => FirmwareLauncher
  private readonly log: (line: string) => void
  private created = 0
  private lastAttachedBoardId: string | null = null

  constructor(private readonly options: HubOptions) {
    this.log = options.log ?? (() => {})
    this.loadProfile = options.loadProfile ?? ((name) => loadRecording(name))
    this.launcher =
      options.launcher ?? ((pair) => firmwareLauncher(pair, this.log, this.builds.signal))
    this.world = new VirtualWorld(undefined, seededRandom((options.seed ?? 1) + 10_000))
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

  listBatteries(): VirtualBattery[] {
    return [...this.batteries.values()]
  }

  getBattery(idOrSlug: string): VirtualBattery | undefined {
    return this.batteries.get(batteryId(idOrSlug))
  }

  createBattery(spec: BatterySpec): VirtualBattery {
    const { cells } = spec
    if (cells != null && (!Number.isInteger(cells) || cells < 1 || cells > MAX_SSBMS_CELLS))
      throw new SpecError(`cells must be 1 to ${MAX_SSBMS_CELLS}`)
    if (spec.follow && cells != null)
      throw new SpecError('a battery that follows a board takes its cells from it')
    const board = spec.follow ? this.get(spec.follow) : null
    if (board === undefined) throw new SpecError(`no board ${spec.follow}`)
    const name = spec.name?.trim() || 'SSBMS Virtual'
    if (!/ssbms/i.test(name))
      throw new SpecError('the name must contain SSBMS, as the app scans for it')
    const slug = slugify(name, 'battery')
    const id = freeId((candidate) => this.batteries.has(candidate), batteryId, slug)
    const battery = new VirtualBattery(id, name, cells, this.log)
    if (board) battery.follow(followed(board))
    this.batteries.set(id, battery)
    this.emit({ type: 'advertise', battery: battery.describe() })
    this.emitBatteries()
    return battery
  }

  removeBattery(battery: VirtualBattery): void {
    this.batteries.delete(battery.id)
    battery.drop()
    this.emit({ type: 'withdraw', id: battery.id, reason: 'removed' })
    this.emitBatteries()
  }

  changeBattery<T>(battery: VirtualBattery, change: () => T): T {
    const wasVisible = battery.visible
    const result = change()
    if (battery.visible && !wasVisible)
      this.emit({ type: 'advertise', battery: battery.describe() })
    if (!battery.visible && wasVisible) {
      const reason = battery.describe().powered ? 'out-of-range' : 'power-off'
      this.emit({ type: 'withdraw', id: battery.id, reason })
    }
    this.emitBatteries()
    return result
  }

  followable(idOrSlug: string) {
    const board = this.get(idOrSlug)
    return board && followed(board)
  }

  snapshot(): HubMessage[] {
    return [
      { type: 'boards', boards: this.list().map((board) => this.describe(board)) },
      ...this.list()
        .filter((board) => board.visible)
        .map((board): HubMessage => ({ type: 'advertise', board: this.describe(board) })),
      { type: 'batteries', batteries: this.listBatteries().map((battery) => battery.describe()) },
      ...this.listBatteries()
        .filter((battery) => battery.visible)
        .map((battery): HubMessage => ({ type: 'advertise', battery: battery.describe() })),
    ]
  }

  subscribe(listener: (message: HubMessage) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  subscribeWorld(listener: (message: WorldMessage) => void): () => void {
    return this.world.subscribe(listener)
  }

  worldSnapshot(): WorldMessage[] {
    return this.world.connectMessages()
  }

  applyWorld(control: WorldControl): void {
    this.world.apply(control)
  }

  async create(spec: BoardSpec): Promise<VirtualBoard> {
    if (spec.vesc && spec.recording)
      throw new SpecError('pick a recording or a VESC firmware, not both')
    if (spec.refloat && !spec.vesc) throw new SpecError('refloat needs vesc')
    let topology: Topology | null = null
    let pair: EmulatedPair | null = null
    try {
      topology = spec.topology ? parseTopology(spec.topology) : null
      pair = spec.vesc ? resolvePair(spec.vesc, spec.refloat) : null
    } catch (error) {
      throw new SpecError(error instanceof Error ? error.message : String(error))
    }
    const recording = spec.recording ?? this.options.recording
    let profile: BoardProfile
    try {
      profile = await this.loadProfile(recording)
    } catch (error) {
      throw new SpecError(error instanceof Error ? error.message : String(error))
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
    this.world.seedOrigin(ride.origin())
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
    const followers = this.listBatteries().filter(
      (battery) => battery.describe().follow === board.id,
    )
    for (const battery of followers) battery.follow(null)
    if (followers.length) this.emitBatteries()
    if (this.world.follow === board.id) this.world.apply({ type: 'follow', target: 'auto' })
    if (this.lastAttachedBoardId === board.id) this.lastAttachedBoardId = null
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
    const motions = new Map<string, ReturnType<VirtualBoard['tick']>>()
    for (const board of this.boards.values()) {
      motions.set(board.id, board.tick(dtMs))
    }
    const driver = this.followedBoard()
    if (!driver || !driver.powered || !driver.faults.inRange) {
      this.world.tick(dtMs, null)
      return
    }
    const motion = motions.get(driver.id)
    if (!motion) {
      this.world.tick(dtMs, null)
      return
    }
    this.world.tick(dtMs, {
      boardId: driver.id,
      distanceM: motion.distanceM,
      speedMps: motion.speedMps,
      bearingDeg: motion.bearingDeg,
      moving: motion.moving,
      replaying: motion.replaying,
      fixes: motion.replaying ? motion.fixes : [],
    })
  }

  private followedBoard(): VirtualBoard | null {
    const target = this.world.follow
    if (target === 'off') return null
    if (target !== 'auto') return this.boards.get(boardId(target)) ?? null
    for (const board of this.boards.values()) {
      if (board.attached) {
        this.lastAttachedBoardId = board.id
        return board
      }
    }
    if (this.lastAttachedBoardId) {
      const last = this.boards.get(this.lastAttachedBoardId)
      if (last) return last
    }
    for (const board of this.boards.values()) {
      if (board.powered && board.faults.inRange) return board
    }
    return this.boards.values().next().value ?? null
  }

  async close(): Promise<void> {
    this.closed = true
    this.builds.abort(new Error('the hub is shutting down'))
    const boards = [...this.list(), ...this.starting]
    this.boards.clear()
    for (const battery of this.batteries.values()) battery.drop()
    this.batteries.clear()
    await Promise.all(boards.map((board) => board.close()))
  }

  private uniqueId(name: string): string {
    const taken = new Set([...this.boards.keys(), ...[...this.starting].map((board) => board.id)])
    return freeId((id) => taken.has(id), boardId, slugify(name))
  }

  private emitBatteries(): void {
    this.emit({
      type: 'batteries',
      batteries: this.listBatteries().map((battery) => battery.describe()),
    })
  }

  private emitBoards(): void {
    this.emit({ type: 'boards', boards: this.list().map((board) => this.describe(board)) })
  }

  private emit(message: HubMessage): void {
    for (const listener of this.listeners) listener(message)
  }
}
