import type { ConfigWrite } from './firmware/worker.ts'
import type { BoardHardware, BoardProfile, RecordedFix } from './profile.ts'
import {
  COMM_BMS_GET_VALUES,
  COMM_CUSTOM_APP_DATA,
  COMM_FORWARD_CAN,
  COMM_FW_VERSION,
  COMM_GET_CUSTOM_CONFIG,
  COMM_GET_CUSTOM_CONFIG_XML,
  COMM_GET_MCCONF,
  COMM_PING_CAN,
  COMM_SET_CHUCK_DATA,
  COMM_SET_CUSTOM_CONFIG,
  COMM_SHUTDOWN,
  COMM_TERMINAL_CMD,
  FrameReassembler,
  REFLOAT_GET_ALLDATA,
  REFLOAT_GET_INFO,
  REFLOAT_LIGHTS_CONTROL,
  REFLOAT_LIGHTS_CONTROL_LEGACY,
  REFLOAT_RC_MOVE,
  REFLOAT_REMOTE,
  encodeFrame,
  refloatCommand,
  view,
} from './protocol.ts'
import type { RideModel } from './ride.ts'

export const GATT_ERROR_STATUS = 133
export const LINK_LOST_STATUS = 8
const CONNECT_TIMEOUT_MS = 5000
const REFUSE_DELAY_MS = 800
const SCAN_FOUND_DELAY_MS = 300
const TRAFFIC_LIMIT = 60
const TRAFFIC_HISTORY_MS = 120_000
export const DEFAULT_CAN_ID = 98

export type ConfigWriteMode =
  'ack' | 'timeout' | 'ack-not-applied' | 'applied-ack-lost' | 'drop-link'

export interface Faults {
  inRange: boolean
  refuseConnects: number
  handshakeDelayMs: number
  latencyMs: number
  jitterMs: number
  dropPercent: number
  corruptPercent: number
  fragmentBytes: number
  configWrite: ConfigWriteMode
  bmsEnabled: boolean
}

export type AppMessage =
  | { type: 'hello'; platform?: string }
  | { type: 'connect' }
  | { type: 'disconnect' }
  | { type: 'scan' }
  | { type: 'stop-scan' }

export type ServerMessage =
  | { type: 'ready' }
  | { type: 'lost'; status: number; message: string }
  | { type: 'found'; rssi: number }
  | { type: 'fix'; fix: RecordedFix }

export interface AppPort {
  text(message: ServerMessage): void
  binary(bytes: Uint8Array): void
}

export type LinkState = 'idle' | 'connecting' | 'linked'

export interface TrafficEntry {
  atMs: number
  direction: 'rx' | 'tx'
  command: string
  bytes: number
  note?: string
}

export function defaultFaults(): Faults {
  return {
    inRange: true,
    refuseConnects: 0,
    handshakeDelayMs: 0,
    latencyMs: 0,
    jitterMs: 0,
    dropPercent: 0,
    corruptPercent: 0,
    fragmentBytes: 0,
    configWrite: 'ack',
    bmsEnabled: true,
  }
}

export function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const COMMAND_NAMES: Record<number, string> = {
  [COMM_FW_VERSION]: 'FW_VERSION',
  [COMM_GET_MCCONF]: 'GET_MCCONF',
  [COMM_TERMINAL_CMD]: 'TERMINAL_CMD',
  [COMM_SET_CHUCK_DATA]: 'SET_CHUCK_DATA',
  [COMM_PING_CAN]: 'PING_CAN',
  [COMM_GET_CUSTOM_CONFIG_XML]: 'GET_CONFIG_XML',
  [COMM_GET_CUSTOM_CONFIG]: 'GET_CONFIG',
  [COMM_SET_CUSTOM_CONFIG]: 'SET_CONFIG',
  [COMM_BMS_GET_VALUES]: 'BMS_VALUES',
  [COMM_SHUTDOWN]: 'SHUTDOWN',
  [COMM_FORWARD_CAN]: 'FORWARD_CAN',
}

const REFLOAT_NAMES: Record<number, string> = {
  [REFLOAT_GET_INFO]: 'REFLOAT_INFO',
  [REFLOAT_GET_ALLDATA]: 'ALLDATA',
  [REFLOAT_RC_MOVE]: 'RC_MOVE',
  [REFLOAT_REMOTE]: 'REMOTE',
  [REFLOAT_LIGHTS_CONTROL]: 'LIGHTS',
  [REFLOAT_LIGHTS_CONTROL_LEGACY]: 'LIGHTS_LEGACY',
}

export function commandName(payload: Uint8Array): string {
  const refloat = refloatCommand(payload)
  if (refloat != null) return REFLOAT_NAMES[refloat] ?? `REFLOAT_${refloat}`
  return COMMAND_NAMES[payload[0]] ?? `COMM_${payload[0]}`
}

export type Topology = { kind: 'direct' } | { kind: 'can-bridge'; canId: number }

export function parseTopology(text: string): Topology {
  const [kind, id, ...extra] = text.trim().toLowerCase().split(':')
  if (kind === 'direct' && id == null) return { kind: 'direct' }
  if (kind !== 'can-bridge' || extra.length > 0)
    throw new Error(`topology: direct or can-bridge[:<can id>], not "${text}"`)
  const canId = id == null ? DEFAULT_CAN_ID : Number(id)
  if (!Number.isInteger(canId) || canId < 0 || canId > 254)
    throw new Error(`topology: CAN id must be 0–254, not "${id}"`)
  return { kind: 'can-bridge', canId }
}

export function topologyLabel(topology: Topology): string {
  return topology.kind === 'direct' ? 'direct' : `can-bridge:${topology.canId}`
}

export function profileTopology(profile: BoardProfile): Topology {
  const { transport } = profile.hardware
  return transport === 'direct' ? { kind: 'direct' } : { kind: 'can-bridge', canId: transport }
}

export interface BackendAnswer {
  replies: Uint8Array[]
  configWrite?: ConfigWrite | null
}

export type MaybePromise<T> = T | Promise<T>

export interface BackendIdentity {
  firmware: string | null
  refloatVersion: string | null
  pollIntervalMs: number | null
}

export type BackendState = 'running' | 'crashed' | 'stopped'

export type BackendStatus =
  | { kind: 'fixture'; recording: string; lightsBits: number; heldConfig: number[] }
  | {
      kind: 'emulated'
      vesc: string
      refloat: string
      state: BackendState
      error: string | null
      lastConfigWrite: ConfigWrite | null
    }

export interface BackendEvents {
  failed(reason: string): void
}

export interface BoardBackend {
  readonly identity: BackendIdentity
  readonly ready: boolean
  bind(events: BackendEvents): void
  answer(request: Uint8Array): MaybePromise<BackendAnswer>
  configAck(confInd: number): Uint8Array
  tick(dtMs: number): Promise<BackendAnswer> | null
  revive(): Promise<void>
  stop(): Promise<void>
  status(): BackendStatus
}

function settle<T>(
  value: MaybePromise<T>,
  then: (result: T) => void,
  fail: (error: unknown) => void,
) {
  if (value instanceof Promise) value.then(then, fail)
  else then(value)
}

export class FixtureBackend implements BoardBackend {
  private lightsBits = 0
  private readonly heldConfig = new Map<number, Uint8Array>()

  constructor(
    private readonly profile: BoardProfile,
    private readonly ride: RideModel,
  ) {}

  get identity(): BackendIdentity {
    const { firmware, refloatVersion, pollIntervalMs } = this.profile.hardware
    return { firmware, refloatVersion, pollIntervalMs }
  }

  readonly ready = true

  bind(): void {}

  tick(): null {
    return null
  }

  async revive(): Promise<void> {}

  async stop(): Promise<void> {}

  configAck(confInd: number): Uint8Array {
    return Uint8Array.of(COMM_SET_CUSTOM_CONFIG, confInd)
  }

  status(): BackendStatus {
    return {
      kind: 'fixture',
      recording: this.profile.name,
      lightsBits: this.lightsBits,
      heldConfig: [...this.heldConfig.keys()],
    }
  }

  answer(request: Uint8Array): BackendAnswer {
    const reply = this.reply(request)
    return { replies: reply ? [reply] : [] }
  }

  private reply(request: Uint8Array): Uint8Array | null {
    switch (request[0]) {
      case COMM_FW_VERSION:
        return this.profile.firmware
      case COMM_GET_MCCONF:
        return this.profile.motorConfig
      case COMM_GET_CUSTOM_CONFIG_XML:
        return this.configXml(request)
      case COMM_GET_CUSTOM_CONFIG:
        return this.config(request[1])
      case COMM_SET_CUSTOM_CONFIG:
        this.heldConfig.set(request[1], request.slice(2))
        return this.configAck(request[1])
      case COMM_CUSTOM_APP_DATA:
        switch (refloatCommand(request)) {
          case REFLOAT_GET_INFO:
            return this.profile.refloatInfo
          case REFLOAT_GET_ALLDATA:
            return this.ride.alldata()
          case REFLOAT_LIGHTS_CONTROL:
          case REFLOAT_LIGHTS_CONTROL_LEGACY:
            return this.lights(request)
          case null:
            return null
        }
    }
    return null
  }

  private configXml(request: Uint8Array): Uint8Array | null {
    if (request.length < 10) return null
    const confInd = request[1]
    const xml = this.profile.configXml.get(confInd)
    if (!xml) return null
    const length = view(request).getInt32(2)
    const offset = view(request).getInt32(6)
    if (offset < 0 || offset >= xml.length || length <= 0) return null
    const slice = xml.subarray(offset, offset + Math.min(xml.length - offset, length))
    const reply = new Uint8Array(10 + slice.length)
    reply[0] = COMM_GET_CUSTOM_CONFIG_XML
    reply[1] = confInd
    view(reply).setInt32(2, xml.length)
    view(reply).setInt32(6, offset)
    reply.set(slice, 10)
    return reply
  }

  private config(confInd: number | undefined): Uint8Array | null {
    if (confInd == null) return null
    const body = this.heldConfig.get(confInd) ?? this.profile.config.get(confInd)
    if (!body) return null
    const reply = new Uint8Array(2 + body.length)
    reply[0] = COMM_GET_CUSTOM_CONFIG
    reply[1] = confInd
    reply.set(body, 2)
    return reply
  }

  private lights(request: Uint8Array): Uint8Array | null {
    if (request.length < 5) return null
    const mask = request[request.length - 2]
    const value = request[request.length - 1]
    this.lightsBits = (this.lightsBits & ~mask) | (value & mask)
    return Uint8Array.of(COMM_CUSTOM_APP_DATA, request[1], request[2], this.lightsBits & 0xff)
  }
}

export type WithdrawReason = 'power-off' | 'crashed' | 'out-of-range' | 'removed'

export interface BoardStatus {
  id: string
  name: string
  powered: boolean
  rssi: number
  topology: string
  backend: BackendStatus
  link: LinkState
  attached: boolean
  platform: string | null
  scanning: boolean
  faults: Faults
  counts: { rx: number; tx: number; dropped: number; corrupted: number }
  traffic: TrafficEntry[]
}

export interface VirtualBoardOptions {
  id: string
  name: string
  topology: Topology
  backend: BoardBackend
  ride: RideModel
  rssi?: number
  random?: () => number
}

type Route = { to: 'controller' | 'bridge'; payload: Uint8Array } | { to: 'nowhere'; note: string }

const DEFAULT_RSSI = -60
const RSSI_JITTER = 8

export class VirtualBoard {
  readonly id: string
  readonly name: string
  readonly topology: Topology
  readonly backend: BoardBackend
  readonly ride: RideModel
  readonly rssi: number
  readonly faults: Faults = defaultFaults()
  private poweredOn = false
  private closed = false
  private powerQueue: Promise<void> = Promise.resolve()
  private visibilityListener: ((visible: boolean) => void) | null = null
  private wasVisible: boolean
  private readonly random: () => number
  private port: AppPort | null = null
  private platform: string | null = null
  private link: LinkState = 'idle'
  private generation = 0
  private scanning = false
  private readonly reassembler = new FrameReassembler()
  private readonly traffic: TrafficEntry[] = []
  private readonly counts = { rx: 0, tx: 0, dropped: 0, corrupted: 0 }
  private readonly timers = new Set<ReturnType<typeof setTimeout>>()

  constructor(options: VirtualBoardOptions) {
    this.id = options.id
    this.name = options.name
    this.topology = options.topology
    this.backend = options.backend
    this.ride = options.ride
    this.rssi = options.rssi ?? DEFAULT_RSSI
    this.random = options.random ?? Math.random
    this.wasVisible = false
    this.backend.bind({ failed: (reason) => this.backendFailed(reason) })
  }

  get powered(): boolean {
    return this.poweredOn
  }

  get visible(): boolean {
    return this.powered && this.backend.ready && this.faults.inRange
  }

  get attached(): boolean {
    return this.port != null
  }

  owns(port: AppPort): boolean {
    return this.port === port
  }

  onVisibility(listener: (visible: boolean) => void): void {
    this.visibilityListener = listener
  }

  withdrawReason(): WithdrawReason {
    if (this.closed) return 'removed'
    if (!this.powered) return 'power-off'
    return this.backend.ready ? 'out-of-range' : 'crashed'
  }

  hardware(): BoardHardware {
    return {
      ...this.backend.identity,
      deviceId: this.id,
      deviceName: this.name,
      transport: this.topology.kind === 'direct' ? 'direct' : this.topology.canId,
      hasBms: this.faults.bmsEnabled,
    }
  }

  attach(port: AppPort): void {
    if (this.port && this.port !== port) this.detach(this.port)
    this.port = port
  }

  detach(port: AppPort): void {
    if (this.port !== port) return
    this.port = null
    this.platform = null
    this.scanning = false
    this.unlink()
  }

  handleText(message: AppMessage): void {
    switch (message.type) {
      case 'hello':
        this.platform = message.platform ?? null
        break
      case 'connect':
        this.connect()
        break
      case 'disconnect':
        this.unlink()
        break
      case 'scan':
        this.scanning = true
        this.reportFoundIfVisible()
        break
      case 'stop-scan':
        this.scanning = false
        break
    }
  }

  handleBinary(bytes: Uint8Array): void {
    if (this.link !== 'linked') return
    for (const packet of this.reassembler.feed(bytes)) {
      this.counts.rx++
      const route = this.route(packet)
      if (route.to === 'nowhere') {
        this.log('rx', packet, route.note)
        continue
      }
      this.log('rx', route.payload)
      if (route.to === 'bridge') this.answerBridge(route.payload)
      else this.answerController(route.payload)
    }
  }

  setPowered(powered: boolean): Promise<void> {
    const next = this.powerQueue.then(() => (powered ? this.powerOn() : this.powerOff()))
    // intentional-suppression: the caller gets the rejection and powerOn notes it; the queue only orders transitions.
    this.powerQueue = next.catch(() => {})
    return next
  }

  setInRange(inRange: boolean): void {
    this.faults.inRange = inRange
    if (!inRange && this.link === 'linked') this.loseLink('board out of range')
    if (inRange) this.reportFoundIfVisible()
    this.emitVisibility()
  }

  dropLink(): void {
    if (this.link === 'linked') this.loseLink('link dropped')
  }

  tick(dtMs: number): void {
    this.ride.step(dtMs)
    for (const fix of this.ride.takeFixes()) this.port?.text({ type: 'fix', fix })
    const answer = this.backend.tick(dtMs)
    if (answer) this.deliver(answer, true)
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    if (this.link !== 'idle') this.loseLink('board removed')
    this.unlink()
    this.poweredOn = false
    await this.backend.stop()
  }

  private async powerOn(): Promise<void> {
    if (this.closed || (this.poweredOn && this.backend.ready)) return
    try {
      await this.backend.revive()
    } catch (error) {
      this.note(`power on failed: ${error instanceof Error ? error.message : String(error)}`)
      throw error
    }
    if (this.closed) return
    this.poweredOn = true
    this.note('power on')
    this.reportFoundIfVisible()
    this.emitVisibility()
  }

  private async powerOff(): Promise<void> {
    if (this.closed || !this.poweredOn) return
    this.poweredOn = false
    this.note('power off')
    if (this.link !== 'idle') this.loseLink('board powered off')
    this.emitVisibility()
    await this.backend.stop()
  }

  status(): BoardStatus {
    return {
      id: this.id,
      name: this.name,
      powered: this.powered,
      rssi: this.rssi,
      topology: topologyLabel(this.topology),
      backend: this.backend.status(),
      link: this.link,
      attached: this.attached,
      platform: this.platform,
      scanning: this.scanning,
      faults: { ...this.faults },
      counts: { ...this.counts },
      traffic: this.traffic.slice(-TRAFFIC_LIMIT),
    }
  }

  trafficSince(atMs: number): TrafficEntry[] {
    return this.traffic.filter((entry) => entry.atMs >= atMs)
  }

  private route(packet: Uint8Array): Route {
    const forwarded = packet[0] === COMM_FORWARD_CAN
    if (forwarded && packet.length < 3) return { to: 'nowhere', note: 'malformed FORWARD_CAN' }
    if (this.topology.kind === 'direct')
      return forwarded
        ? { to: 'nowhere', note: `no CAN bus on a direct board (CAN ${packet[1]})` }
        : { to: 'controller', payload: packet }
    if (!forwarded) return { to: 'bridge', payload: packet }
    if (packet[1] !== this.topology.canId)
      return { to: 'nowhere', note: `no CAN device ${packet[1]}` }
    return { to: 'controller', payload: packet.subarray(2) }
  }

  private answerBridge(request: Uint8Array): void {
    if (request[0] === COMM_PING_CAN && this.topology.kind === 'can-bridge')
      return this.reply(Uint8Array.of(COMM_PING_CAN, this.topology.canId))
    this.note(`bridge ignores unforwarded ${commandName(request)}`)
  }

  private answerController(request: Uint8Array): void {
    switch (request[0]) {
      case COMM_PING_CAN:
        return this.reply(Uint8Array.of(COMM_PING_CAN))
      case COMM_BMS_GET_VALUES:
        return this.reply(this.faults.bmsEnabled ? this.ride.bms() : null)
      case COMM_SET_CUSTOM_CONFIG:
        return this.writeConfig(request)
      case COMM_SHUTDOWN:
        return this.handleShutdown(request)
      default:
        return this.forward(request, true)
    }
  }

  private forward(request: Uint8Array, deliver: boolean): void {
    this.deliver(this.backend.answer(request), deliver)
  }

  private deliver(answer: MaybePromise<BackendAnswer>, deliver: boolean): void {
    const generation = this.generation
    settle(
      answer,
      ({ replies, configWrite }) => {
        if (configWrite) this.note(`firmware config write ${configWrite}`)
        if (!deliver || generation !== this.generation) return
        for (const reply of replies) this.reply(reply)
      },
      (error: unknown) => this.note(error instanceof Error ? error.message : String(error)),
    )
  }

  private handleShutdown(request: Uint8Array): void {
    if (request.length < 3) return
    const force = request[1]
    const restart = request[2]
    if (restart !== 0) return
    if (force === 0 && Math.abs(this.ride.snapshot().speedKmh) > 0.5) {
      this.note('shutdown ignored while moving')
      return
    }
    void this.setPowered(false)
  }

  private writeConfig(request: Uint8Array): void {
    if (request.length < 6) return
    const mode = this.faults.configWrite
    this.note(`config write ${mode}`)
    switch (mode) {
      case 'ack':
        return this.forward(request, true)
      case 'timeout':
        return
      case 'ack-not-applied':
        return this.reply(this.backend.configAck(request[1]))
      case 'applied-ack-lost':
        return this.forward(request, false)
      case 'drop-link':
        return this.loseLink('link dropped during config write')
    }
  }

  private backendFailed(reason: string): void {
    if (this.link === 'connecting') this.refuse(reason)
    else if (this.link === 'linked') this.loseLink(reason)
    else this.note(reason)
    this.emitVisibility()
  }

  private emitVisibility(): void {
    const visible = this.visible
    if (visible === this.wasVisible) return
    this.wasVisible = visible
    this.visibilityListener?.(visible)
  }

  private connect(): void {
    if (this.link !== 'idle') return
    this.link = 'connecting'
    const generation = this.generation
    if (!this.visible) {
      this.later(CONNECT_TIMEOUT_MS, generation, () => this.refuse(this.unreachable()))
      return
    }
    if (this.faults.refuseConnects > 0) {
      this.faults.refuseConnects--
      this.later(REFUSE_DELAY_MS, generation, () => this.refuse('connect refused'))
      return
    }
    this.later(this.faults.handshakeDelayMs, generation, () => {
      if (!this.visible) return this.refuse(this.unreachable())
      this.link = 'linked'
      this.reassembler.reset()
      this.note('link ready')
      this.port?.text({ type: 'ready' })
    })
  }

  private unreachable(): string {
    if (!this.powered) return 'board powered off'
    return this.backend.ready ? 'board not in range' : 'board firmware not running'
  }

  private refuse(reason: string): void {
    this.link = 'idle'
    this.generation++
    this.note(reason)
    this.port?.text({ type: 'lost', status: GATT_ERROR_STATUS, message: reason })
  }

  private loseLink(reason: string): void {
    this.unlink()
    this.note(reason)
    this.port?.text({ type: 'lost', status: LINK_LOST_STATUS, message: reason })
  }

  private unlink(): void {
    this.link = 'idle'
    this.generation++
    for (const timer of this.timers) clearTimeout(timer)
    this.timers.clear()
  }

  private reportFoundIfVisible(): void {
    if (!this.scanning || !this.visible) return
    const generation = this.generation
    this.later(SCAN_FOUND_DELAY_MS, generation, () => {
      if (!this.scanning || !this.visible) return
      this.scanning = false
      this.port?.text({ type: 'found', rssi: this.rssi - Math.round(this.random() * RSSI_JITTER) })
    })
  }

  private later(delayMs: number, generation: number, block: () => void): void {
    const timer = setTimeout(
      () => {
        this.timers.delete(timer)
        if (generation === this.generation) block()
      },
      Math.max(0, delayMs),
    )
    this.timers.add(timer)
  }

  private reply(payload: Uint8Array | null): void {
    if (!payload || this.link !== 'linked') return
    if (this.random() * 100 < this.faults.dropPercent) {
      this.counts.dropped++
      this.log('tx', payload, 'dropped')
      return
    }
    const frame = encodeFrame(payload)
    let note: string | undefined
    if (this.random() * 100 < this.faults.corruptPercent) {
      frame[frame.length - 3] ^= 0xff
      this.counts.corrupted++
      note = 'bad crc'
    }
    const delay = this.faults.latencyMs + this.random() * this.faults.jitterMs
    const generation = this.generation
    const send = () => {
      this.counts.tx++
      this.log('tx', payload, note)
      const size = this.faults.fragmentBytes > 0 ? this.faults.fragmentBytes : frame.length
      for (let offset = 0; offset < frame.length; offset += size)
        this.port?.binary(frame.slice(offset, offset + size))
    }
    if (delay <= 0) send()
    else this.later(delay, generation, send)
  }

  private log(direction: 'rx' | 'tx', payload: Uint8Array, note?: string): void {
    this.push({
      atMs: Date.now(),
      direction,
      command: commandName(payload),
      bytes: payload.length,
      note,
    })
  }

  private note(message: string): void {
    this.push({ atMs: Date.now(), direction: 'tx', command: 'LINK', bytes: 0, note: message })
  }

  private push(entry: TrafficEntry): void {
    this.traffic.push(entry)
    const cutoff = entry.atMs - TRAFFIC_HISTORY_MS
    if (this.traffic[0].atMs < cutoff)
      this.traffic.splice(
        0,
        this.traffic.findIndex((kept) => kept.atMs >= cutoff),
      )
  }
}
