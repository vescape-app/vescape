import type { FirmwareInputs } from './firmware/inputs.ts'
import type { BoardProfile, RecordedFix } from './profile.ts'
import {
  COMM_BMS_GET_VALUES,
  COMM_CUSTOM_APP_DATA,
  REFLOAT_FAULT_MODE,
  REFLOAT_GET_ALLDATA,
  REFLOAT_MAGIC,
  putFloat32Auto,
  putInt16,
  putInt32,
  putUint8,
  readFloat32Auto,
  view,
} from './protocol.ts'

const GRAVITY = 9.81
const BOARD_KG = 13
const WHEEL_RADIUS_M = 0.14
const TORQUE_PER_AMP_NM = 0.6
const POLE_PAIRS = 15
const KMH_PER_VOLT = 0.62
const PACK_RESISTANCE_OHM = 0.12
const PAD_ADC_V = 3.1
const MAX_ACCEL_MPS2 = 2
const MAX_BRAKE_MPS2 = 4.5

export const RUN_STATE = {
  startup: 0,
  running: 1,
  tiltback: 2,
  faultPitch: 6,
  faultRoll: 7,
  faultSwitchHalf: 8,
  faultSwitchFull: 9,
  faultStartup: 11,
} as const

export const RUN_STATE_NAMES: Record<number, string> = {
  [-1]: 'FAULT',
  0: 'STARTUP',
  1: 'RUNNING',
  2: 'TILTBACK',
  3: 'WHEELSLIP',
  4: 'UPSIDEDOWN',
  5: 'FLYWHEEL',
  6: 'FAULT_PITCH',
  7: 'FAULT_ROLL',
  8: 'FAULT_SW_HALF',
  9: 'FAULT_SW_FULL',
  11: 'FAULT_STARTUP',
}

export interface RideInput {
  throttle: number
  carve: number
  leftPad: boolean
  rightPad: boolean
}

export interface RideSettings {
  riderKg: number
  slopePct: number
  ambientC: number
  heatMultiplier: number
  capacityAh: number
  chargerA: number
  cells: number
}

export interface RideOverrides {
  mosfetTempOffsetC: number
  motorTempOffsetC: number
  weakCell: number | null
  weakCellSagMv: number
  pitchDeg: number | null
  rollDeg: number | null
  faultCode: number | null
  bumpsDeg: number
  imuNoiseDeg: number
}

const RESTING_PITCH_DEG = 16
const START_SOC = 0.9
const CHARGER_OVERHEAD_V = 0.5
const CHARGE_TAPER_SOC = 0.1
const BUMP_SETTLE_S = 0.35
const BUMP_FULL_SPEED_MPS = 3

export function defaultOverrides(): RideOverrides {
  return {
    mosfetTempOffsetC: 0,
    motorTempOffsetC: 0,
    weakCell: null,
    weakCellSagMv: 0,
    pitchDeg: null,
    rollDeg: null,
    faultCode: null,
    bumpsDeg: 0,
    imuNoiseDeg: 0,
  }
}

export interface RideSnapshot {
  mode: 'live' | 'replay'
  replayPositionMs: number
  replayDurationMs: number
  speedKmh: number
  cruiseKmh: number | null
  pitchDeg: number
  rollDeg: number
  state: number
  switchState: number
  dutyPct: number
  motorCurrentA: number
  batteryCurrentA: number
  batteryVoltageV: number
  soc: number
  mosfetTempC: number
  motorTempC: number
  odometerKm: number
  cellVoltages: number[]
  headingDeg: number
}

const OCV_CURVE: [number, number][] = [
  [0, 3.0],
  [0.05, 3.3],
  [0.1, 3.45],
  [0.2, 3.55],
  [0.5, 3.7],
  [0.8, 3.95],
  [1, 4.15],
]

export function cellOcv(soc: number): number {
  const s = Math.max(0, Math.min(1, soc))
  for (let i = 1; i < OCV_CURVE.length; i++) {
    const [s1, v1] = OCV_CURVE[i]
    const [s0, v0] = OCV_CURVE[i - 1]
    if (s <= s1) return v0 + ((s - s0) / (s1 - s0)) * (v1 - v0)
  }
  return OCV_CURVE.at(-1)![1]
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function approach(current: number, target: number, rate: number, dtS: number): number {
  const step = rate * dtS
  return Math.abs(target - current) <= step ? target : current + Math.sign(target - current) * step
}

function defaultTemplate(): Uint8Array {
  const payload = new Uint8Array(42)
  payload[0] = COMM_CUSTOM_APP_DATA
  payload[1] = REFLOAT_MAGIC
  payload[2] = REFLOAT_GET_ALLDATA
  payload[3] = 2
  return payload
}

function seedCellOffsetsMv(cells: number): number[] {
  return Array.from({ length: cells }, (_, i) => Math.round(Math.sin(i * 2.3) * 4))
}

export class RideModel {
  readonly settings: RideSettings
  readonly overrides: RideOverrides = defaultOverrides()
  readonly input: RideInput = { throttle: 0, carve: 0, leftPad: false, rightPad: false }
  mode: 'live' | 'replay' = 'live'

  private readonly template: Uint8Array
  private readonly odometerBaseM: number
  private readonly defaultCells: number
  private cellOffsetsMv: number[]
  private speedMps = 0
  private pitchDeg = RESTING_PITCH_DEG
  private rollDeg = 0
  private bumpPitchDeg = 0
  private bumpRollDeg = 0
  private imuPitchDeg = 0
  private imuRollDeg = 0
  private state: number = RUN_STATE.faultStartup
  private motorCurrentA = 0
  private batteryCurrentA = 0
  private soc = START_SOC
  private mosfetTempC = 0
  private motorTempC = 0
  private distanceM = 0
  private distanceAbsM = 0
  private ampHours = 0
  private ampHoursCharged = 0
  private wattHours = 0
  private wattHoursCharged = 0
  private readonly originLatitude: number
  private readonly originLongitude: number
  private readonly originHeadingDeg: number
  private headingDeg = 0
  private stepDistanceM = 0
  private replayPositionMs = 0
  private replayCursor = 0
  private replayFixCursor = 0
  private pendingFixes: RecordedFix[] = []
  private cruiseKmh: number | null = null
  private cruiseIntegral = 0

  constructor(
    private readonly profile: BoardProfile,
    private readonly random: () => number = Math.random,
  ) {
    this.template =
      profile.telemetry
        .find((frame) => frame.payload.length >= 42 && frame.payload[3] >= 2)
        ?.payload.slice() ?? defaultTemplate()
    const recordedVoltage = view(this.template).getInt16(23) / 10
    this.defaultCells = recordedVoltage > 10 ? Math.round(recordedVoltage / 4.05) : 20
    this.settings = this.defaultSettings()
    this.cellOffsetsMv = seedCellOffsetsMv(this.settings.cells)
    this.odometerBaseM = this.template[3] >= 2 ? readFloat32Auto(this.template, 35) : 0
    this.coolDown()
    const origin = profile.fixes[0]
    this.originLatitude = origin?.latitude ?? 51.1079
    this.originLongitude = origin?.longitude ?? 17.0385
    this.originHeadingDeg = origin?.bearingDeg ?? 0
    this.headingDeg = this.originHeadingDeg
  }

  origin(): { latitude: number; longitude: number; headingDeg: number } {
    return {
      latitude: this.originLatitude,
      longitude: this.originLongitude,
      headingDeg: this.originHeadingDeg,
    }
  }

  takeMotion(): {
    distanceM: number
    speedMps: number
    bearingDeg: number
    moving: boolean
    replaying: boolean
    fixes: RecordedFix[]
  } {
    const distanceM = this.stepDistanceM
    this.stepDistanceM = 0
    const fixes = this.pendingFixes
    this.pendingFixes = []
    return {
      distanceM,
      speedMps: this.speedMps,
      bearingDeg: this.headingDeg,
      moving: Math.abs(this.speedMps) > 0.01 || Math.abs(distanceM) > 1e-6 || this.engaged,
      replaying: this.mode === 'replay',
      fixes,
    }
  }

  reset(): void {
    this.setCruise(null)
    Object.assign(this.settings, this.defaultSettings())
    Object.assign(this.overrides, defaultOverrides())
    Object.assign(this.input, { throttle: 0, carve: 0, leftPad: false, rightPad: false })
    this.cellOffsetsMv = seedCellOffsetsMv(this.settings.cells)
    this.speedMps = 0
    this.pitchDeg = RESTING_PITCH_DEG
    this.rollDeg = 0
    this.bumpPitchDeg = 0
    this.bumpRollDeg = 0
    this.imuPitchDeg = 0
    this.imuRollDeg = 0
    this.state = RUN_STATE.faultStartup
    this.motorCurrentA = 0
    this.batteryCurrentA = 0
    this.soc = START_SOC
    this.stepDistanceM = 0
    this.replayPositionMs = 0
    this.replayCursor = 0
    this.replayFixCursor = 0
    this.pendingFixes = []
    this.coolDown()
  }

  setCruise(speedKmh: number | null): void {
    this.cruiseKmh = speedKmh
    this.cruiseIntegral = 0
    if (speedKmh == null) this.input.throttle = 0
  }

  get cruising(): boolean {
    return this.cruiseKmh != null
  }

  coolDown(): void {
    this.mosfetTempC = this.settings.ambientC
    this.motorTempC = this.settings.ambientC
  }

  private defaultSettings(): RideSettings {
    return {
      riderKg: 80,
      slopePct: 0,
      ambientC: 20,
      heatMultiplier: 1,
      chargerA: 0,
      capacityAh: 10,
      cells: this.defaultCells,
    }
  }

  setCells(cells: number): void {
    this.settings.cells = clamp(Math.round(cells), 1, 60)
    this.cellOffsetsMv = seedCellOffsetsMv(this.settings.cells)
  }

  setSoc(soc: number): void {
    this.soc = clamp(soc, 0, 1)
  }

  startReplay(): void {
    this.mode = 'replay'
    this.replayPositionMs = 0
    this.replayCursor = 0
    this.replayFixCursor = 0
    this.stepDistanceM = 0
    this.pendingFixes = []
  }

  startLive(): void {
    this.mode = 'live'
    this.speedMps = 0
    this.stepDistanceM = 0
    this.pendingFixes = []
  }

  get mounted(): boolean {
    return this.input.leftPad && this.input.rightPad
  }

  get engaged(): boolean {
    return this.state === RUN_STATE.running || this.state === RUN_STATE.tiltback
  }

  get voltage(): number {
    const ocv = cellOcv(this.soc) * this.settings.cells
    return ocv - this.batteryCurrentA * PACK_RESISTANCE_OHM
  }

  get charging(): boolean {
    return this.settings.chargerA > 0
  }

  private get chargeCurrentA(): number {
    if (!this.charging || this.soc >= 1) return 0
    return this.settings.chargerA * clamp((1 - this.soc) / CHARGE_TAPER_SOC, 0.05, 1)
  }

  private get dutyRatio(): number {
    const maxKmh = Math.max(1, this.voltage * KMH_PER_VOLT)
    return (this.speedMps * 3.6) / maxKmh
  }

  private get switchState(): number {
    if (this.input.leftPad && this.input.rightPad) return 2
    return this.input.leftPad || this.input.rightPad ? 1 : 0
  }

  private stepCruise(targetKmh: number, dtMs: number): void {
    if (!this.input.leftPad && !this.input.rightPad) {
      this.setCruise(null)
      return
    }
    if (!this.engaged) {
      this.cruiseIntegral = 0
      this.input.throttle = 0
      return
    }
    const error = targetKmh - this.speedMps * 3.6
    this.cruiseIntegral = clamp(this.cruiseIntegral + error * 0.001 * dtMs, -8, 8)
    const throttle = clamp(error * 0.12 + this.cruiseIntegral * 0.05, -1, 1)
    this.input.throttle = Math.round(throttle * 100) / 100
  }

  step(dtMs: number): void {
    if (dtMs <= 0) return
    if (this.mode === 'replay') {
      this.stepReplay(dtMs)
      return
    }
    const dtS = dtMs / 1000
    if (this.cruiseKmh != null) this.stepCruise(this.cruiseKmh, dtMs)
    this.stepEngagement()
    const massKg = this.settings.riderKg + BOARD_KG
    const slope = Math.atan(this.settings.slopePct / 100)
    let accel = 0
    if (this.engaged) {
      const throttle = clamp(this.input.throttle, -1, 1)
      accel = throttle >= 0 ? throttle * MAX_ACCEL_MPS2 : throttle * MAX_BRAKE_MPS2
      if (throttle === 0)
        accel = -Math.sign(this.speedMps) * Math.min(Math.abs(this.speedMps), 0.15)
      if (this.dutyRatio > 0.85 && accel > 0) accel = Math.min(accel, (0.92 - this.dutyRatio) * 20)
    } else {
      accel = -Math.sign(this.speedMps) * Math.min(Math.abs(this.speedMps) / dtS, 6)
    }
    const nextSpeed = this.speedMps + accel * dtS
    this.speedMps = this.engaged
      ? clamp(nextSpeed, -3, 40)
      : Math.abs(nextSpeed) < 0.05
        ? 0
        : nextSpeed

    const rolling = 0.015 * massKg * GRAVITY * Math.sign(this.speedMps)
    const aero = 0.5 * 1.2 * 0.45 * this.speedMps * Math.abs(this.speedMps)
    const climb = massKg * GRAVITY * Math.sin(slope)
    const force = this.engaged ? massKg * accel + rolling + aero + climb : 0
    this.motorCurrentA = (force * WHEEL_RADIUS_M) / TORQUE_PER_AMP_NM
    this.batteryCurrentA =
      this.motorCurrentA * clamp(Math.abs(this.dutyRatio), 0, 1) + 0.4 - this.chargeCurrentA

    const ampHours = (this.batteryCurrentA * dtS) / 3600
    this.soc = clamp(this.soc - ampHours / this.settings.capacityAh, 0, 1)
    if (ampHours >= 0) {
      this.ampHours += ampHours
      this.wattHours += ampHours * this.voltage
    } else {
      this.ampHoursCharged -= ampHours
      this.wattHoursCharged -= ampHours * this.voltage
    }
    this.stepThermal(dtS)
    this.stepAttitude(accel, dtS)
    this.stepImu(dtS)
    this.stepPosition(dtS)
  }

  private stepEngagement(): void {
    const ground = Math.abs(this.speedMps) < 0.5
    if (this.engaged) {
      if (!this.input.leftPad && !this.input.rightPad)
        this.state = ground ? RUN_STATE.faultSwitchFull : RUN_STATE.faultSwitchHalf
      else if (!this.mounted && ground) this.state = RUN_STATE.faultSwitchHalf
      else this.state = this.dutyRatio > 0.8 ? RUN_STATE.tiltback : RUN_STATE.running
      if (Math.abs(this.overrides.rollDeg ?? 0) > 60) this.state = RUN_STATE.faultRoll
      if (Math.abs(this.overrides.pitchDeg ?? 0) > 30) this.state = RUN_STATE.faultPitch
      return
    }
    if (this.state === RUN_STATE.faultSwitchHalf && !ground) return
    if (this.mounted && Math.abs(this.overrides.pitchDeg ?? 0) < 10) this.state = RUN_STATE.running
    else if (this.state === RUN_STATE.faultSwitchHalf && ground)
      this.state = RUN_STATE.faultSwitchFull
  }

  private stepThermal(dtS: number): void {
    const heat = this.settings.heatMultiplier
    const ambient = this.settings.ambientC
    const current2 = this.motorCurrentA * this.motorCurrentA
    const airflow = 1 + Math.abs(this.speedMps) / 10
    this.mosfetTempC +=
      (current2 * 0.0001 * heat - (this.mosfetTempC - ambient) * 0.01 * airflow) * dtS
    this.motorTempC +=
      (current2 * 0.00003 * heat - (this.motorTempC - ambient) * 0.0017 * airflow) * dtS
  }

  private stepAttitude(accel: number, dtS: number): void {
    const tiltback =
      this.state === RUN_STATE.tiltback ? clamp((this.dutyRatio - 0.8) * 60, 0, 6) : 0
    const targetPitch = this.engaged ? accel * 0.6 + tiltback : RESTING_PITCH_DEG
    this.pitchDeg = approach(this.pitchDeg, targetPitch, this.engaged ? 20 : 40, dtS)
    const targetRoll = this.engaged ? clamp(this.input.carve, -1, 1) * 18 : 0
    this.rollDeg = approach(this.rollDeg, targetRoll, 45, dtS)
  }

  private stepImu(dtS: number): void {
    const { bumpsDeg, imuNoiseDeg } = this.overrides
    const terrainDeg = bumpsDeg * clamp(Math.abs(this.speedMps) / BUMP_FULL_SPEED_MPS, 0, 1)
    const keep = Math.exp(-dtS / BUMP_SETTLE_S)
    const kickDeg = terrainDeg * Math.sqrt(1 - keep * keep)
    this.bumpPitchDeg = this.bumpPitchDeg * keep + kickDeg * this.gaussian()
    this.bumpRollDeg = this.bumpRollDeg * keep + kickDeg * this.gaussian()
    this.imuPitchDeg = this.bumpPitchDeg + imuNoiseDeg * this.gaussian()
    this.imuRollDeg = this.bumpRollDeg + imuNoiseDeg * this.gaussian()
  }

  private gaussian(): number {
    const u = 1 - this.random()
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * this.random())
  }

  private stepPosition(dtS: number): void {
    const turnRateDegS = clamp(this.input.carve, -1, 1) * clamp(Math.abs(this.speedMps) * 6, 0, 45)
    this.headingDeg =
      (this.headingDeg + turnRateDegS * dtS * Math.sign(this.speedMps || 1) + 360) % 360
    const distance = this.speedMps * dtS
    this.distanceM += distance
    this.distanceAbsM += Math.abs(distance)
    this.stepDistanceM += distance
  }

  private stepReplay(dtMs: number): void {
    this.replayPositionMs += dtMs
    const { telemetry, fixes, durationMs } = this.profile
    if (this.replayPositionMs > durationMs) {
      this.replayPositionMs = 0
      this.replayCursor = 0
      this.replayFixCursor = 0
    }
    while (
      this.replayCursor + 1 < telemetry.length &&
      telemetry[this.replayCursor + 1].t <= this.replayPositionMs
    ) {
      this.replayCursor++
    }
    while (
      this.replayFixCursor < fixes.length &&
      fixes[this.replayFixCursor].t <= this.replayPositionMs
    ) {
      const fix = fixes[this.replayFixCursor++]
      if (fix.bearingDeg != null) this.headingDeg = ((fix.bearingDeg % 360) + 360) % 360
      this.pendingFixes.push(fix)
    }
  }

  private replayFrame(): Uint8Array | null {
    return this.profile.telemetry[this.replayCursor]?.payload ?? null
  }

  alldata(): Uint8Array {
    if (this.overrides.faultCode != null) {
      return Uint8Array.of(
        COMM_CUSTOM_APP_DATA,
        REFLOAT_MAGIC,
        REFLOAT_GET_ALLDATA,
        REFLOAT_FAULT_MODE,
        this.overrides.faultCode,
      )
    }
    const recorded = this.mode === 'replay' ? this.replayFrame() : null
    const payload = (recorded ?? this.template).slice()
    if (!recorded) this.writeLive(payload)
    this.writeOverrides(payload)
    return payload
  }

  private writeLive(payload: Uint8Array): void {
    const voltage = this.voltage
    const erpm = (this.speedMps / (2 * Math.PI * WHEEL_RADIUS_M)) * 60 * POLE_PAIRS
    putInt16(payload, 4, this.motorCurrentA * 10)
    putInt16(payload, 6, (this.pitchDeg + this.imuPitchDeg) * 10)
    putInt16(payload, 8, (this.rollDeg + this.imuRollDeg) * 10)
    payload[10] = (payload[10] & 0xf0) | (this.state & 0x0f)
    payload[11] = (payload[11] & 0xf0) | this.switchState
    putUint8(payload, 12, (this.input.leftPad ? PAD_ADC_V : 0.2) * 50)
    putUint8(payload, 13, (this.input.rightPad ? PAD_ADC_V : 0.2) * 50)
    putInt16(payload, 20, (this.pitchDeg + this.imuPitchDeg) * 10)
    putInt16(payload, 23, voltage * 10)
    putInt16(payload, 25, erpm)
    putInt16(payload, 27, this.speedMps * 10)
    putInt16(payload, 29, this.motorCurrentA * 10)
    putInt16(payload, 31, this.batteryCurrentA * 10)
    putUint8(payload, 33, 128 + clamp(this.dutyRatio, -1, 1) * 100)
    if (payload.length >= 42) {
      putFloat32Auto(payload, 35, this.odometerBaseM + this.distanceAbsM)
      putUint8(payload, 39, this.mosfetTempC * 2)
      putUint8(payload, 40, this.motorTempC * 2)
    }
  }

  private writeOverrides(payload: Uint8Array): void {
    const { pitchDeg, rollDeg, mosfetTempOffsetC, motorTempOffsetC } = this.overrides
    if (pitchDeg != null) {
      putInt16(payload, 20, pitchDeg * 10)
      putInt16(payload, 6, pitchDeg * 10)
    }
    if (rollDeg != null) putInt16(payload, 8, rollDeg * 10)
    if (payload.length >= 42) {
      putUint8(payload, 39, payload[39] + mosfetTempOffsetC * 2)
      putUint8(payload, 40, payload[40] + motorTempOffsetC * 2)
    }
  }

  cellVoltages(): number[] {
    const recorded = this.mode === 'replay' ? this.replayFrame() : null
    const packV = recorded ? view(recorded).getInt16(23) / 10 : this.voltage
    const load = Math.max(0, this.batteryCurrentA)
    return this.cellOffsetsMv.map((offsetMv, index) => {
      const weak =
        this.overrides.weakCell === index ? this.overrides.weakCellSagMv * (1 + load / 20) : 0
      return packV / this.settings.cells + (offsetMv - weak) / 1000
    })
  }

  bms(): Uint8Array {
    const cells = this.cellVoltages()
    const total = cells.reduce((sum, v) => sum + v, 0)
    const temps = [this.settings.ambientC + 4, this.settings.ambientC + 5]
    const size = 1 + 24 + 1 + cells.length * 2 + cells.length + 1 + temps.length * 2 + 8 + 3
    const payload = new Uint8Array(size)
    payload[0] = COMM_BMS_GET_VALUES
    let o = 1
    putInt32(payload, o, total * 1e6)
    putInt32(
      payload,
      (o += 4),
      this.charging ? (this.settings.cells * 4.2 + CHARGER_OVERHEAD_V) * 1e6 : 0,
    )
    putInt32(payload, (o += 4), -this.batteryCurrentA * 1e6)
    putInt32(payload, (o += 4), -this.batteryCurrentA * 1e6)
    putInt32(payload, (o += 4), (1 - this.soc) * this.settings.capacityAh * 1e3)
    putInt32(
      payload,
      (o += 4),
      (1 - this.soc) * this.settings.capacityAh * 3.7 * this.settings.cells * 1e3,
    )
    o += 4
    payload[o++] = cells.length
    for (const cell of cells) {
      putInt16(payload, o, cell * 1e3)
      o += 2
    }
    o += cells.length
    payload[o++] = temps.length
    for (const temp of temps) {
      putInt16(payload, o, temp * 100)
      o += 2
    }
    putInt16(payload, o, this.settings.ambientC * 100 + 800)
    putInt16(payload, o + 2, this.settings.ambientC * 100)
    putInt16(payload, o + 4, 4000)
    putInt16(payload, o + 6, Math.max(...temps) * 100)
    o += 8
    putUint8(payload, o++, this.soc * 255)
    putUint8(payload, o++, 255)
    payload[o] = 0
    return payload
  }

  firmwareInputs(): FirmwareInputs {
    const { pitchDeg, rollDeg, mosfetTempOffsetC, motorTempOffsetC, faultCode } = this.overrides
    const deg = Math.PI / 180
    return {
      speedMs: this.speedMps,
      erpm: (this.speedMps / (2 * Math.PI * WHEEL_RADIUS_M)) * 60 * POLE_PAIRS,
      pitchRad: (pitchDeg ?? this.pitchDeg + this.imuPitchDeg) * deg,
      rollRad: (rollDeg ?? this.rollDeg + this.imuRollDeg) * deg,
      yawRad: this.headingDeg * deg,
      inputVoltageV: this.voltage,
      tempFetC: this.mosfetTempC + mosfetTempOffsetC,
      tempMotorC: this.motorTempC + motorTempOffsetC,
      motorCurrentA: this.motorCurrentA,
      inputCurrentA: this.batteryCurrentA,
      duty: clamp(this.dutyRatio, -1, 1),
      adc1V: this.input.leftPad ? PAD_ADC_V : 0.2,
      adc2V: this.input.rightPad ? PAD_ADC_V : 0.2,
      odometerM: this.odometerBaseM + this.distanceAbsM,
      distanceM: this.distanceM,
      distanceAbsM: this.distanceAbsM,
      ampHours: this.ampHours,
      ampHoursCharged: this.ampHoursCharged,
      wattHours: this.wattHours,
      wattHoursCharged: this.wattHoursCharged,
      batteryLevel: this.soc,
      fault: faultCode ?? 0,
    }
  }

  snapshot(): RideSnapshot {
    const frame = this.alldata()
    const fault = frame[3] === REFLOAT_FAULT_MODE
    const data = view(frame)
    const read16 = (offset: number) => (fault ? 0 : data.getInt16(offset))
    return {
      mode: this.mode,
      replayPositionMs: this.replayPositionMs,
      replayDurationMs: this.profile.durationMs,
      speedKmh: (read16(27) / 10) * 3.6,
      cruiseKmh: this.cruiseKmh,
      pitchDeg: read16(20) / 10,
      rollDeg: read16(8) / 10,
      state: fault ? -1 : frame[10] & 0x0f,
      switchState: fault ? 0 : frame[11] & 0x0f,
      dutyPct: fault ? 0 : frame[33] - 128,
      motorCurrentA: read16(29) / 10,
      batteryCurrentA: read16(31) / 10,
      batteryVoltageV: read16(23) / 10,
      soc: this.soc,
      mosfetTempC: fault || frame.length < 42 ? 0 : frame[39] / 2,
      motorTempC: fault || frame.length < 42 ? 0 : frame[40] / 2,
      odometerKm: fault || frame.length < 42 ? 0 : readFloat32Auto(frame, 35) / 1000,
      cellVoltages: this.cellVoltages(),
      headingDeg: this.headingDeg,
    }
  }
}
