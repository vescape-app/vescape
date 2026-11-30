import { readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'

import {
  COMM_BMS_GET_VALUES,
  COMM_CUSTOM_APP_DATA,
  COMM_FORWARD_CAN,
  COMM_FW_VERSION,
  COMM_GET_CUSTOM_CONFIG,
  COMM_GET_CUSTOM_CONFIG_XML,
  COMM_GET_MCCONF,
  FrameReassembler,
  REFLOAT_GET_ALLDATA,
  REFLOAT_GET_INFO,
  parseFwVersion,
  parseRefloatVersion,
  refloatCommand,
  unwrapCan,
  view,
} from './protocol.ts'

export const FIXTURE_DIR = join(import.meta.dir, '../../shared/fixtures')
const FALLBACK_MOTOR_CONFIG = join(FIXTURE_DIR, 'mcconf/thor301-release_6_05.bin')

export interface TimedPayload {
  t: number
  payload: Uint8Array
}

export interface RecordedFix {
  t: number
  latitude: number
  longitude: number
  speedMps: number | null
  bearingDeg: number | null
  accuracyM: number | null
  altitudeM: number | null
}

export interface BoardHardware {
  deviceId: string
  deviceName: string
  transport: 'direct' | number
  firmware: string | null
  refloatVersion: string | null
  hasBms: boolean
  pollIntervalMs: number | null
}

export interface BoardProfile {
  name: string
  hardware: BoardHardware
  firmware: Uint8Array | null
  refloatInfo: Uint8Array | null
  motorConfig: Uint8Array | null
  configXml: Map<number, Uint8Array>
  config: Map<number, Uint8Array>
  telemetry: TimedPayload[]
  bms: TimedPayload[]
  fixes: RecordedFix[]
  durationMs: number
}

interface RecordingLine {
  t?: number
  kind?: string
  direction?: string
  base64?: string
  transport?: string
  deviceId?: string
  deviceName?: string
  pollIntervalMs?: number
  latitude?: number
  longitude?: number
  speedMps?: number
  bearingDeg?: number
  accuracyM?: number
  altitudeM?: number
}

function lines(jsonl: string): RecordingLine[] {
  const parsed: RecordingLine[] = []
  for (const line of jsonl.split('\n')) {
    if (!line.trim()) continue
    try {
      parsed.push(JSON.parse(line) as RecordingLine)
    } catch {
      continue
    }
  }
  return parsed
}

function addXmlChunk(xml: Map<number, Uint8Array>, payload: Uint8Array): void {
  if (payload.length < 10) return
  const confInd = payload[1]
  const total = view(payload).getInt32(2)
  const offset = view(payload).getInt32(6)
  const chunk = payload.subarray(10)
  if (total <= 0 || offset < 0 || offset + chunk.length > total) return
  const assembly = xml.get(confInd)?.length === total ? xml.get(confInd)! : new Uint8Array(total)
  assembly.set(chunk, offset)
  xml.set(confInd, assembly)
}

function decodeTransport(
  meta: RecordingLine | undefined,
  recordedCanId: number | null,
): 'direct' | number {
  const stored = meta?.transport
  if (stored === 'direct') return 'direct'
  const canId = stored ? Number(stored) : NaN
  if (Number.isInteger(canId) && canId >= 0 && canId <= 255) return canId
  return recordedCanId ?? 'direct'
}

export function parseRecording(name: string, jsonl: string): BoardProfile {
  const all = lines(jsonl)
  const meta = all[0]?.kind === 'meta' ? all[0] : undefined
  let firmware: Uint8Array | null = null
  let refloatInfo: Uint8Array | null = null
  let motorConfig: Uint8Array | null = null
  const configXml = new Map<number, Uint8Array>()
  const config = new Map<number, Uint8Array>()
  const telemetry: TimedPayload[] = []
  const bms: TimedPayload[] = []
  const fixes: RecordedFix[] = []
  let recordedCanId: number | null = null
  const rx = new FrameReassembler()
  const tx = new FrameReassembler()

  for (const line of all) {
    const t = line.t ?? 0
    if (line.kind === 'location' && line.latitude != null && line.longitude != null) {
      fixes.push({
        t,
        latitude: line.latitude,
        longitude: line.longitude,
        speedMps: line.speedMps ?? null,
        bearingDeg: line.bearingDeg ?? null,
        accuracyM: line.accuracyM ?? null,
        altitudeM: line.altitudeM ?? null,
      })
      continue
    }
    if (line.kind !== 'ble-chunk' || !line.base64) continue
    const bytes = Uint8Array.from(Buffer.from(line.base64, 'base64'))
    if (line.direction === 'tx') {
      for (const packet of tx.feed(bytes)) {
        if (packet[0] === COMM_FORWARD_CAN && packet.length >= 2) recordedCanId ??= packet[1]
      }
      continue
    }
    for (const packet of rx.feed(bytes)) {
      const payload = unwrapCan(packet)?.payload
      if (!payload) continue
      switch (payload[0]) {
        case COMM_FW_VERSION:
          firmware ??= payload
          break
        case COMM_GET_MCCONF:
          motorConfig ??= payload
          break
        case COMM_GET_CUSTOM_CONFIG_XML:
          addXmlChunk(configXml, payload)
          break
        case COMM_GET_CUSTOM_CONFIG:
          if (payload.length > 1 && !config.has(payload[1]))
            config.set(payload[1], payload.slice(2))
          break
        case COMM_BMS_GET_VALUES:
          bms.push({ t, payload })
          break
        case COMM_CUSTOM_APP_DATA: {
          const command = refloatCommand(payload)
          if (command === REFLOAT_GET_INFO) refloatInfo ??= payload
          else if (command === REFLOAT_GET_ALLDATA) telemetry.push({ t, payload })
          break
        }
      }
    }
  }

  const durationMs = Math.max(telemetry.at(-1)?.t ?? 0, fixes.at(-1)?.t ?? 0, bms.at(-1)?.t ?? 0)
  return {
    name,
    hardware: {
      deviceId: meta?.deviceId || 'virtual-board',
      deviceName: meta?.deviceName || 'Virtual Board',
      transport: decodeTransport(meta, recordedCanId),
      firmware: firmware ? parseFwVersion(firmware) : null,
      refloatVersion: refloatInfo ? parseRefloatVersion(refloatInfo) : null,
      hasBms: bms.length > 0,
      pollIntervalMs: meta?.pollIntervalMs && meta.pollIntervalMs > 0 ? meta.pollIntervalMs : null,
    },
    firmware,
    refloatInfo,
    motorConfig,
    configXml,
    config,
    telemetry,
    bms,
    fixes,
    durationMs,
  }
}

async function fixtureNames(): Promise<string[]> {
  return (await readdir(FIXTURE_DIR))
    .filter((file) => file.endsWith('.jsonl'))
    .map((file) => basename(file, '.jsonl'))
    .sort()
}

async function readRecording(name: string): Promise<BoardProfile> {
  return parseRecording(name, await Bun.file(join(FIXTURE_DIR, `${name}.jsonl`)).text())
}

function hasBoardProbeReplies(profile: BoardProfile): boolean {
  return profile.hardware.firmware != null && profile.hardware.refloatVersion != null
}

export async function fixtureRecordings(): Promise<string[]> {
  const profiles = await Promise.all((await fixtureNames()).map(readRecording))
  return profiles.filter(hasBoardProbeReplies).map(({ name }) => name)
}

export async function loadRecording(name: string): Promise<BoardProfile> {
  if (!(await fixtureNames()).includes(name))
    throw new Error(`Recording not found: ${name}; pick one from shared/fixtures`)
  const profile = await readRecording(name)
  if (!hasBoardProbeReplies(profile))
    throw new Error(`Recording ${name} needs both firmware and Refloat INFO replies`)
  profile.motorConfig ??= Uint8Array.of(
    COMM_GET_MCCONF,
    ...(await Bun.file(FALLBACK_MOTOR_CONFIG).bytes()),
  )
  return profile
}
