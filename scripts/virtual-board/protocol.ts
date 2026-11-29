export const COMM_FW_VERSION = 0
export const COMM_GET_MCCONF = 14
export const COMM_TERMINAL_CMD = 20
export const COMM_PRINT = 21
export const COMM_FORWARD_CAN = 34
export const COMM_SET_CHUCK_DATA = 35
export const COMM_CUSTOM_APP_DATA = 36
export const COMM_PING_CAN = 62
export const COMM_GET_CUSTOM_CONFIG_XML = 92
export const COMM_GET_CUSTOM_CONFIG = 93
export const COMM_SET_CUSTOM_CONFIG = 95
export const COMM_BMS_GET_VALUES = 96

export const REFLOAT_MAGIC = 101
export const REFLOAT_GET_INFO = 0
export const REFLOAT_RC_MOVE = 7
export const REFLOAT_GET_ALLDATA = 10
export const REFLOAT_REMOTE = 15
export const REFLOAT_LIGHTS_CONTROL = 20
export const REFLOAT_LIGHTS_CONTROL_LEGACY = 202
export const REFLOAT_FAULT_MODE = 69

export function crc16(data: Uint8Array): number {
  let crc = 0
  for (const byte of data) {
    crc ^= byte << 8
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
    }
  }
  return crc
}

export function encodeFrame(payload: Uint8Array): Uint8Array {
  const short = payload.length <= 255
  const header = short ? 2 : 3
  const frame = new Uint8Array(header + payload.length + 3)
  if (short) {
    frame[0] = 0x02
    frame[1] = payload.length
  } else {
    frame[0] = 0x03
    frame[1] = (payload.length >> 8) & 0xff
    frame[2] = payload.length & 0xff
  }
  frame.set(payload, header)
  const crc = crc16(payload)
  frame[header + payload.length] = (crc >> 8) & 0xff
  frame[header + payload.length + 1] = crc & 0xff
  frame[header + payload.length + 2] = 0x03
  return frame
}

export class FrameReassembler {
  private buffer = new Uint8Array(0)

  reset(): void {
    this.buffer = new Uint8Array(0)
  }

  feed(chunk: Uint8Array): Uint8Array[] {
    const merged = new Uint8Array(this.buffer.length + chunk.length)
    merged.set(this.buffer)
    merged.set(chunk, this.buffer.length)
    let view = merged
    const packets: Uint8Array[] = []
    while (view.length > 0) {
      const start = view[0]
      if (start !== 0x02 && start !== 0x03) {
        view = view.subarray(1)
        continue
      }
      const headerLen = start === 0x02 ? 2 : 3
      if (view.length < headerLen) break
      const len = start === 0x02 ? view[1] : (view[1] << 8) | view[2]
      const total = headerLen + len + 3
      if (view.length < total) break
      if (view[total - 1] !== 0x03) {
        view = view.subarray(1)
        continue
      }
      const payload = view.slice(headerLen, headerLen + len)
      const actual = (view[headerLen + len] << 8) | view[headerLen + len + 1]
      if (crc16(payload) === actual) {
        packets.push(payload)
        view = view.subarray(total)
      } else {
        view = view.subarray(1)
      }
    }
    this.buffer = view.slice()
    return packets
  }
}

export function unwrapCan(
  packet: Uint8Array,
): { canId: number | null; payload: Uint8Array } | null {
  if (packet.length === 0) return null
  if (packet[0] !== COMM_FORWARD_CAN) return { canId: null, payload: packet }
  return packet.length > 2 ? { canId: packet[1], payload: packet.subarray(2) } : null
}

export function refloatCommand(payload: Uint8Array): number | null {
  return payload.length >= 3 && payload[0] === COMM_CUSTOM_APP_DATA && payload[1] === REFLOAT_MAGIC
    ? payload[2]
    : null
}

export function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

export function putInt16(bytes: Uint8Array, offset: number, value: number): void {
  view(bytes).setInt16(offset, Math.max(-32768, Math.min(32767, Math.round(value))))
}

export function putUint8(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = Math.max(0, Math.min(255, Math.round(value)))
}

export function putInt32(bytes: Uint8Array, offset: number, value: number): void {
  view(bytes).setInt32(offset, Math.round(value))
}

export function putFloat32Auto(bytes: Uint8Array, offset: number, value: number): void {
  if (value === 0 || !Number.isFinite(value)) {
    putInt32(bytes, offset, 0)
    return
  }
  const neg = value < 0
  const abs = Math.abs(value)
  let exponent = Math.floor(Math.log2(abs)) + 1
  let sig = abs / 2 ** exponent
  if (sig < 0.5) {
    sig *= 2
    exponent -= 1
  }
  const sigI = Math.round((sig - 0.5) * 2 * 8388608) & 0x7fffff
  const eRaw = (exponent + 126) & 0xff
  view(bytes).setUint32(offset, ((neg ? 1 : 0) << 31) | (eRaw << 23) | sigI)
}

export function readFloat32Auto(bytes: Uint8Array, offset: number): number {
  const raw = view(bytes).getUint32(offset)
  const eRaw = (raw >>> 23) & 0xff
  const sigI = raw & 0x7fffff
  if (eRaw === 0 && sigI === 0) return 0
  const sig = sigI / (8388608 * 2) + 0.5
  const result = sig * 2 ** (eRaw - 126)
  return raw >>> 31 ? -result : result
}

export function parseFwVersion(payload: Uint8Array): string | null {
  if (payload.length < 3) return null
  const major = payload[1]
  const minor = payload[2]
  let end = 3
  while (end < payload.length && payload[end] !== 0) end++
  const hwName = end > 3 ? new TextDecoder().decode(payload.subarray(3, end)) : null
  let offset = end + 1 + 15
  const customConfigs: string[] = []
  if (offset < payload.length) {
    const count = payload[offset++]
    for (let i = 0; i < count; i++) {
      const start = offset
      while (offset < payload.length && payload[offset] !== 0) offset++
      if (offset > start)
        customConfigs.push(new TextDecoder().decode(payload.subarray(start, offset)))
      offset++
    }
  }
  return [
    `FW ${major}.${String(minor).padStart(2, '0')}`,
    ...(hwName ? [hwName] : []),
    ...(customConfigs.length ? [customConfigs.join(', ')] : []),
  ].join(' · ')
}

function fixedString(payload: Uint8Array, offset: number, length: number): string {
  const slice = payload.subarray(offset, Math.min(offset + length, payload.length))
  const nul = slice.indexOf(0)
  return new TextDecoder().decode(nul < 0 ? slice : slice.subarray(0, nul)).trim()
}

export function parseRefloatVersion(payload: Uint8Array): string | null {
  const data = 3
  if (payload.length <= data) return null
  if (payload[data] !== 2) {
    if (payload.length < data + 3) return null
    return `Float/Refloat ${Math.floor(payload[data] / 10)}.${payload[data] % 10}`
  }
  if (payload.length < data + 25) return null
  const raw = fixedString(payload, data + 2, 20)
  const name = raw ? raw[0].toUpperCase() + raw.slice(1) : 'Refloat'
  const suffix = payload.length >= data + 45 ? fixedString(payload, data + 25, 20) : ''
  const suffixPart = !suffix ? '' : suffix.startsWith('-') ? suffix : `-${suffix}`
  return `${name} ${payload[data + 22]}.${payload[data + 23]}.${payload[data + 24]}${suffixPart}`
}
