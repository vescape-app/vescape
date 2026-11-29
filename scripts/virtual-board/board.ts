import type { BoardProfile, RecordedFix } from './profile.ts'
import {
  COMM_BMS_GET_VALUES,
  COMM_CUSTOM_APP_DATA,
  COMM_FW_VERSION,
  COMM_GET_CUSTOM_CONFIG,
  COMM_GET_CUSTOM_CONFIG_XML,
  COMM_GET_MCCONF,
  COMM_PING_CAN,
  COMM_SET_CHUCK_DATA,
  COMM_SET_CUSTOM_CONFIG,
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
  unwrapCan,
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

export interface BoardStatus {
  link: LinkState
  attached: boolean
  platform: string | null
  scanning: boolean
  faults: Faults
  lightsBits: number
  heldConfig: number[]
  counts: { rx: number; tx: number; dropped: number; corrupted: number }
  traffic: TrafficEntry[]
}

export class VirtualBoard {
  readonly faults: Faults = defaultFaults()
  private port: AppPort | null = null
  private platform: string | null = null
  private link: LinkState = 'idle'
  private generation = 0
  private scanning = false
  private lightsBits = 0
  private readonly heldConfig = new Map<number, Uint8Array>()
  private readonly reassembler = new FrameReassembler()
  private readonly traffic: TrafficEntry[] = []
  private readonly counts = { rx: 0, tx: 0, dropped: 0, corrupted: 0 }
  private readonly timers = new Set<ReturnType<typeof setTimeout>>()

  constructor(
    private readonly profile: BoardProfile,
    private readonly ride: RideModel,
    private readonly random: () => number = Math.random,
  ) {}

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

  get attached(): boolean {
    return this.port != null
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
      const unwrapped = unwrapCan(packet)
      if (!unwrapped) continue
      this.counts.rx++
      this.log('rx', unwrapped.payload)
      this.answer(unwrapped.payload)
    }
  }

  setInRange(inRange: boolean): void {
    this.faults.inRange = inRange
    if (!inRange && this.link === 'linked') this.loseLink('board out of range')
    if (inRange) this.reportFoundIfVisible()
  }

  dropLink(): void {
    if (this.link === 'linked') this.loseLink('link dropped')
  }

  sendFixes(fixes: RecordedFix[]): void {
    for (const fix of fixes) this.port?.text({ type: 'fix', fix })
  }

  status(): BoardStatus {
    return {
      link: this.link,
      attached: this.attached,
      platform: this.platform,
      scanning: this.scanning,
      faults: { ...this.faults },
      lightsBits: this.lightsBits,
      heldConfig: [...this.heldConfig.keys()],
      counts: { ...this.counts },
      traffic: this.traffic.slice(-TRAFFIC_LIMIT),
    }
  }

  private connect(): void {
    if (this.link !== 'idle') return
    this.link = 'connecting'
    const generation = this.generation
    if (!this.faults.inRange) {
      this.later(CONNECT_TIMEOUT_MS, generation, () => this.refuse('board not in range'))
      return
    }
    if (this.faults.refuseConnects > 0) {
      this.faults.refuseConnects--
      this.later(REFUSE_DELAY_MS, generation, () => this.refuse('connect refused'))
      return
    }
    this.later(this.faults.handshakeDelayMs, generation, () => {
      this.link = 'linked'
      this.reassembler.reset()
      this.note('link ready')
      this.port?.text({ type: 'ready' })
    })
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
    if (!this.scanning || !this.faults.inRange) return
    const generation = this.generation
    this.later(SCAN_FOUND_DELAY_MS, generation, () => {
      if (!this.scanning || !this.faults.inRange) return
      this.scanning = false
      this.port?.text({ type: 'found', rssi: -55 - Math.round(this.random() * 20) })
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

  private answer(request: Uint8Array): void {
    switch (request[0]) {
      case COMM_FW_VERSION:
        return this.reply(this.profile.firmware)
      case COMM_GET_MCCONF:
        return this.reply(this.profile.motorConfig)
      case COMM_BMS_GET_VALUES:
        return this.reply(this.faults.bmsEnabled ? this.ride.bms() : null)
      case COMM_GET_CUSTOM_CONFIG_XML:
        return this.reply(this.configXml(request))
      case COMM_GET_CUSTOM_CONFIG:
        return this.reply(this.config(request[1]))
      case COMM_SET_CUSTOM_CONFIG:
        return this.writeConfig(request)
      case COMM_PING_CAN: {
        const transport = this.profile.hardware.transport
        return this.reply(
          transport === 'direct'
            ? Uint8Array.of(COMM_PING_CAN)
            : Uint8Array.of(COMM_PING_CAN, transport),
        )
      }
      case COMM_CUSTOM_APP_DATA:
        switch (refloatCommand(request)) {
          case REFLOAT_GET_INFO:
            return this.reply(this.profile.refloatInfo)
          case REFLOAT_GET_ALLDATA:
            return this.reply(this.ride.alldata())
          case REFLOAT_LIGHTS_CONTROL:
          case REFLOAT_LIGHTS_CONTROL_LEGACY:
            return this.reply(this.lights(request))
        }
    }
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

  private writeConfig(request: Uint8Array): void {
    if (request.length < 6) return
    const confInd = request[1]
    const ack = Uint8Array.of(COMM_SET_CUSTOM_CONFIG, confInd)
    const apply = () => this.heldConfig.set(confInd, request.slice(2))
    const mode = this.faults.configWrite
    this.note(`config write ${mode}`)
    switch (mode) {
      case 'ack':
        apply()
        return this.reply(ack)
      case 'timeout':
        return
      case 'ack-not-applied':
        return this.reply(ack)
      case 'applied-ack-lost':
        apply()
        return
      case 'drop-link':
        return this.loseLink('link dropped during config write')
    }
  }

  private lights(request: Uint8Array): Uint8Array | null {
    if (request.length < 5) return null
    const mask = request[request.length - 2]
    const value = request[request.length - 1]
    this.lightsBits = (this.lightsBits & ~mask) | (value & mask)
    return Uint8Array.of(COMM_CUSTOM_APP_DATA, request[1], request[2], this.lightsBits & 0xff)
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

  trafficSince(atMs: number): TrafficEntry[] {
    return this.traffic.filter((entry) => entry.atMs >= atMs)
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
