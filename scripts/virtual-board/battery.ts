import type { Command } from './commands.ts'
import { num, onOff } from './commands.ts'
import { crc16 } from './protocol.ts'
import { clamp } from './ride.ts'

export const BATTERY_ID_PREFIX = 'vbat:'
export const MAX_SSBMS_CELLS = 32
const ADDRESS = 0x16
const READ = 0x03
const CELL_COUNT_REGISTER = 0x0200
const CELL_VOLTAGE_REGISTER = 0x0020
const REQUEST_BYTES = 8
const DEFAULT_RSSI = -60
const DEFAULT_CELLS = 20
const REQUEST_LIMIT = 60

export type SsbmsVerdict = 'reply' | 'not-a-read' | 'malformed' | 'unknown-register'

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex')

function reply(register: number, values: number[]): Uint8Array {
  const payload = values.flatMap((value) => [(value >> 8) & 0xff, value & 0xff])
  const body = [ADDRESS, READ, register >> 8, register & 0xff, payload.length, ...payload]
  const crc = crc16(Uint8Array.from(body))
  return Uint8Array.from([...body, crc & 0xff, crc >> 8])
}

export function answerSsbms(
  request: Uint8Array,
  cellsMv: number[],
): { verdict: SsbmsVerdict; frame: Uint8Array | null } {
  const refuse = (verdict: SsbmsVerdict) => ({ verdict, frame: null })
  if (request.length < 2 || request[0] !== ADDRESS) return refuse('malformed')
  if (request[1] !== READ) return refuse('not-a-read')
  if (request.length !== REQUEST_BYTES) return refuse('malformed')
  if (crc16(request.subarray(0, 6)) !== (request[6] | (request[7] << 8))) return refuse('malformed')
  const register = (request[2] << 8) | request[3]
  const count = (request[4] << 8) | request[5]
  if (register === CELL_COUNT_REGISTER && count === 1)
    return { verdict: 'reply', frame: reply(register, [cellsMv.length]) }
  if (register === CELL_VOLTAGE_REGISTER && count === cellsMv.length)
    return { verdict: 'reply', frame: reply(register, cellsMv) }
  return refuse('unknown-register')
}

export interface BatterySettings {
  cells: number
  cellV: number
  weakCell: number | null
  weakCellMv: number
  inRange: boolean
  mute: boolean
  corrupt: boolean
  splitBytes: number
}

export interface BatteryRequest {
  atMs: number
  verdict: SsbmsVerdict
  hex: string
}

export interface BatterySpec {
  name?: string
  follow?: string
  cells?: number
}

export interface HubBattery {
  id: string
  name: string
  rssi: number
  powered: boolean
  follow: string | null
}

export interface BatteryState extends HubBattery {
  linked: boolean
  settings: BatterySettings
  cellVoltages: number[]
  counts: { requests: number; replies: number; unsafe: number }
  requests: BatteryRequest[]
}

export type BatteryServerMessage = { type: 'ready' } | { type: 'rssi'; rssi: number }

export interface BatteryPort {
  text(message: BatteryServerMessage): void
  binary(bytes: Uint8Array): void
  close(): void
}

export interface FollowedBoard {
  id: string
  cellVoltages(): number[]
}

export class VirtualBattery {
  readonly rssi = DEFAULT_RSSI
  readonly settings: BatterySettings
  private poweredOn = true
  private port: BatteryPort | null = null
  private followed: FollowedBoard | null = null
  private readonly requests: BatteryRequest[] = []
  private readonly counts = { requests: 0, replies: 0, unsafe: 0 }

  constructor(
    readonly id: string,
    readonly name: string,
    cells = DEFAULT_CELLS,
    private readonly log: (line: string) => void = () => {},
  ) {
    this.settings = {
      cells,
      cellV: 3.9,
      weakCell: null,
      weakCellMv: 60,
      inRange: true,
      mute: false,
      corrupt: false,
      splitBytes: 0,
    }
  }

  get visible(): boolean {
    return this.poweredOn && this.settings.inRange
  }

  describe(): HubBattery {
    return {
      id: this.id,
      name: this.name,
      rssi: this.rssi,
      powered: this.poweredOn,
      follow: this.followed?.id ?? null,
    }
  }

  state(): BatteryState {
    return {
      ...this.describe(),
      linked: this.port != null,
      settings: { ...this.settings },
      cellVoltages: this.cellsMv().map((mv) => mv / 1000),
      counts: { ...this.counts },
      requests: [...this.requests],
    }
  }

  setPowered(on: boolean): void {
    this.poweredOn = on
    if (!on) this.drop()
  }

  setInRange(inRange: boolean): void {
    this.settings.inRange = inRange
    if (!inRange) this.drop()
  }

  follow(board: FollowedBoard | null): void {
    this.followed = board
  }

  attach(port: BatteryPort): boolean {
    if (!this.visible || this.port) return false
    this.port = port
    port.text({ type: 'ready' })
    return true
  }

  detach(port: BatteryPort): void {
    if (this.port === port) this.port = null
  }

  drop(): void {
    const port = this.port
    this.port = null
    port?.close()
  }

  handleText(port: BatteryPort, type: unknown): void {
    if (port === this.port && type === 'rssi') port.text({ type: 'rssi', rssi: this.rssi })
  }

  handleBinary(port: BatteryPort, request: Uint8Array): void {
    if (port !== this.port) return
    const { verdict, frame } = answerSsbms(request, this.cellsMv())
    this.counts.requests += 1
    this.requests.push({ atMs: Date.now(), verdict, hex: hex(request) })
    if (this.requests.length > REQUEST_LIMIT) this.requests.shift()
    if (verdict === 'not-a-read') {
      this.counts.unsafe += 1
      this.log(`${this.id}: NOT A READ ${hex(request)}`)
    }
    if (!frame || this.settings.mute) return
    if (this.settings.corrupt) frame[frame.length - 1] ^= 0xff
    const size = this.settings.splitBytes || frame.length
    for (let at = 0; at < frame.length; at += size) port.binary(frame.slice(at, at + size))
    this.counts.replies += 1
  }

  private cellsMv(): number[] {
    if (this.followed) return this.followed.cellVoltages().map((volts) => Math.round(volts * 1000))
    const { cells, cellV, weakCell, weakCellMv } = this.settings
    return Array.from({ length: cells }, (_, index) =>
      Math.round(cellV * 1000 - (index === weakCell ? weakCellMv : 0)),
    )
  }
}

export interface BatteryContext {
  battery: VirtualBattery
  board: (idOrSlug: string) => FollowedBoard | undefined
}

const toggle = (token: string | undefined, name: string): boolean =>
  token === '1' ? true : token === '0' ? false : onOff(token, name)

const ownCells = ({ battery }: BatteryContext): void => {
  const { follow } = battery.describe()
  if (follow) throw new Error(`cells come from ${follow}; change them there or use "follow off"`)
}

export const BATTERY_COMMANDS: Command<BatteryContext>[] = [
  {
    name: 'cells',
    group: 'cells',
    help: 'number of cells, 1 to 32',
    args: [{ name: 'count', hint: '<N>' }],
    run: ([count], ctx) => {
      ownCells(ctx)
      const { settings } = ctx.battery
      settings.cells = clamp(Math.round(num(count, 'cells')), 1, MAX_SSBMS_CELLS)
      if (settings.weakCell != null && settings.weakCell >= settings.cells) settings.weakCell = null
    },
  },
  {
    name: 'volts',
    group: 'cells',
    help: 'voltage of every healthy cell',
    args: [{ name: 'volts', hint: '<V>' }],
    run: ([volts], ctx) => {
      ownCells(ctx)
      ctx.battery.settings.cellV = clamp(num(volts, 'volts'), 0, 5)
    },
  },
  {
    name: 'weak',
    group: 'cells',
    help: 'pull one cell below the others (default 60 mV)',
    args: [
      { name: 'cell', hint: '<cell> or off' },
      { name: 'mv', hint: '[mV]' },
    ],
    run: ([cell, mv], ctx) => {
      ownCells(ctx)
      const { settings } = ctx.battery
      if (cell === 'off') {
        settings.weakCell = null
        return
      }
      const index = Math.round(num(cell, 'weak')) - 1
      if (index < 0 || index >= settings.cells) throw new Error(`weak: pick 1 to ${settings.cells}`)
      const sagMv = mv == null ? settings.weakCellMv : clamp(num(mv, 'weak'), 0, 5000)
      Object.assign(settings, { weakCell: index, weakCellMv: sagMv })
    },
  },
  {
    name: 'follow',
    group: 'cells',
    help: "read a Virtual Board's pack, so cells sag with its ride",
    args: [{ name: 'board', hint: '<board id> or off' }],
    run: ([id], ctx) => {
      if (!id) throw new Error('follow: give a board id or off')
      const board = id === 'off' ? null : ctx.board(id)
      if (board === undefined) throw new Error(`follow: no board ${id}`)
      ctx.battery.follow(board)
    },
  },
  {
    name: 'split',
    group: 'link',
    help: 'split replies into N-byte notifications; 0 keeps them whole',
    args: [{ name: 'bytes', hint: '<bytes>' }],
    run: ([bytes], { battery }) => {
      battery.settings.splitBytes = clamp(Math.round(num(bytes, 'split')), 0, 512)
    },
  },
  {
    name: 'mute',
    group: 'link',
    help: 'stay connected but stop answering',
    args: [{ name: 'on', hint: 'on or off' }],
    run: ([on], { battery }) => {
      battery.settings.mute = toggle(on, 'mute')
    },
  },
  {
    name: 'corrupt',
    group: 'link',
    help: 'break the CRC of every reply',
    args: [{ name: 'on', hint: 'on or off' }],
    run: ([on], { battery }) => {
      battery.settings.corrupt = toggle(on, 'corrupt')
    },
  },
  {
    name: 'drop',
    group: 'link',
    help: 'disconnect the app',
    args: [],
    run: (_args, { battery }) => battery.drop(),
  },
  {
    name: 'range',
    group: 'link',
    help: 'battery in or out of radio range',
    args: [{ name: 'where', hint: 'in or out' }],
    run: ([where], { battery }) => battery.setInRange(toggle(where, 'range')),
  },
]
