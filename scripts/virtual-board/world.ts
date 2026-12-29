import type { Command } from './commands.ts'
import { num } from './commands.ts'
import type { RecordedFix } from './profile.ts'
import { clamp } from './ride.ts'

export type WorldGpsMode = 'live' | 'weak' | 'lost' | 'off'
export type WorldHeadingMode = 'follow' | 'fixed' | 'spin' | 'off'

export interface WorldOrigin {
  latitude: number
  longitude: number
  headingDeg?: number
}

export interface WorldBoardMotion {
  boardId: string
  distanceM: number
  speedMps: number
  bearingDeg: number
  moving: boolean
  replaying: boolean
  fixes: RecordedFix[]
}

export interface WorldSnapshot {
  gpsMode: WorldGpsMode
  gpsActive: boolean
  latitude: number
  longitude: number
  speedMps: number
  bearingDeg: number
  accuracyM: number
  altitudeM: number
  jitterM: number
  headingMode: WorldHeadingMode
  headingDeg: number | null
  spinDegPerSec: number
  follow: string
  followedBoardId: string | null
}

export type WorldMessage =
  | { type: 'world'; gpsActive: boolean; headingDeg: number | null }
  | { type: 'fix'; fix: RecordedFix }
  | { type: 'heading'; headingDeg: number | null }

export type WorldControl =
  | { type: 'gps-mode'; mode: WorldGpsMode; accuracyM?: number }
  | { type: 'accuracy'; accuracyM: number }
  | { type: 'altitude'; altitudeM: number }
  | { type: 'jitter'; jitterM: number }
  | { type: 'position'; latitude: number; longitude: number }
  | { type: 'jump'; meters: number; bearingDeg?: number }
  | { type: 'heading'; mode: WorldHeadingMode; headingDeg?: number; spinDegPerSec?: number }
  | { type: 'follow'; target: string }
  | { type: 'reset' }

const DEFAULT_LATITUDE = 51.1079
const DEFAULT_LONGITUDE = 17.0385
const DEFAULT_LIVE_ACCURACY_M = 4
const DEFAULT_WEAK_ACCURACY_M = 35
const DEFAULT_ALTITUDE_M = 120
const FIX_INTERVAL_MS = 1000
const HEADING_INTERVAL_MS = 100
const HEADING_MIN_DELTA_DEG = 0.5
const METERS_PER_DEG_LAT = 111_320

function normalizeDeg(degrees: number): number {
  return ((degrees % 360) + 360) % 360
}

function headingDiffDeg(a: number, b: number): number {
  return Math.abs(((((b - a) % 360) + 540) % 360) - 180)
}

function offsetLatLon(
  latitude: number,
  longitude: number,
  northMeters: number,
  eastMeters: number,
): { latitude: number; longitude: number } {
  const nextLat = clamp(latitude + northMeters / METERS_PER_DEG_LAT, -89.9, 89.9)
  const cosLat = Math.max(Math.cos((nextLat * Math.PI) / 180), 1e-6)
  const nextLon = longitude + eastMeters / (METERS_PER_DEG_LAT * cosLat)
  return { latitude: nextLat, longitude: nextLon }
}

export class VirtualWorld {
  private origin: Required<WorldOrigin>
  private originSeeded = false
  private moved = false
  private gpsMode: WorldGpsMode = 'live'
  private liveAccuracyOverrideM: number | null = null
  private weakAccuracyM = DEFAULT_WEAK_ACCURACY_M
  private altitudeM = DEFAULT_ALTITUDE_M
  private jitterM = 0
  private latitude: number
  private longitude: number
  private speedMps = 0
  private bearingDeg: number
  private headingMode: WorldHeadingMode = 'follow'
  private headingDeg: number
  private spinDegPerSec = 0
  private followTarget = 'auto'
  private followedBoardId: string | null = null
  private fixClockMs = 0
  private headingClockMs = 0
  private lastEmittedHeadingDeg: number | null = null
  private readonly listeners = new Set<(message: WorldMessage) => void>()

  constructor(
    origin?: WorldOrigin,
    private readonly random: () => number = Math.random,
  ) {
    this.origin = {
      latitude: origin?.latitude ?? DEFAULT_LATITUDE,
      longitude: origin?.longitude ?? DEFAULT_LONGITUDE,
      headingDeg: normalizeDeg(origin?.headingDeg ?? 0),
    }
    this.originSeeded = origin != null
    this.latitude = this.origin.latitude
    this.longitude = this.origin.longitude
    this.bearingDeg = this.origin.headingDeg
    this.headingDeg = this.origin.headingDeg
  }

  get gpsActive(): boolean {
    return this.gpsMode !== 'off'
  }

  get follow(): string {
    return this.followTarget
  }

  get effectiveAccuracyM(): number {
    return this.gpsMode === 'weak'
      ? this.weakAccuracyM
      : (this.liveAccuracyOverrideM ?? DEFAULT_LIVE_ACCURACY_M)
  }

  get reportedHeadingDeg(): number | null {
    return !this.gpsActive || this.headingMode === 'off'
      ? null
      : Number(normalizeDeg(this.headingDeg).toFixed(1))
  }

  seedOrigin(origin: WorldOrigin): void {
    if (this.originSeeded || this.moved) return
    this.origin = {
      latitude: origin.latitude,
      longitude: origin.longitude,
      headingDeg: normalizeDeg(origin.headingDeg ?? 0),
    }
    this.originSeeded = true
    this.latitude = this.origin.latitude
    this.longitude = this.origin.longitude
    this.bearingDeg = this.origin.headingDeg
    if (this.headingMode === 'follow') this.headingDeg = this.origin.headingDeg
  }

  subscribe(listener: (message: WorldMessage) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  connectMessages(): WorldMessage[] {
    const messages: WorldMessage[] = [this.worldStateMessage()]
    if (this.gpsMode === 'live' || this.gpsMode === 'weak') {
      messages.push({ type: 'fix', fix: this.buildFix() })
    }
    return messages
  }

  snapshot(): WorldSnapshot {
    return {
      gpsMode: this.gpsMode,
      gpsActive: this.gpsActive,
      latitude: this.latitude,
      longitude: this.longitude,
      speedMps: this.speedMps,
      bearingDeg: this.bearingDeg,
      accuracyM: this.effectiveAccuracyM,
      altitudeM: this.altitudeM,
      jitterM: this.jitterM,
      headingMode: this.headingMode,
      headingDeg: this.reportedHeadingDeg,
      spinDegPerSec: this.spinDegPerSec,
      follow: this.followTarget,
      followedBoardId: this.followedBoardId,
    }
  }

  tick(dtMs: number, motion: WorldBoardMotion | null): void {
    const dtS = dtMs / 1000
    this.followedBoardId = motion?.boardId ?? null

    if (motion && motion.replaying) {
      this.fixClockMs = 0
      for (const fix of motion.fixes) {
        this.moved = true
        this.latitude = fix.latitude
        this.longitude = fix.longitude
        this.speedMps = fix.speedMps ?? Math.abs(motion.speedMps)
        if (fix.bearingDeg != null) this.bearingDeg = normalizeDeg(fix.bearingDeg)
        if (this.headingMode === 'follow') this.headingDeg = this.bearingDeg
        if (this.gpsMode === 'live' || this.gpsMode === 'weak') {
          this.emit({ type: 'fix', fix: this.applyNoiseToFix(fix) })
        }
      }
    } else if (motion && motion.moving) {
      this.moved = true
      this.bearingDeg = normalizeDeg(motion.bearingDeg)
      if (Math.abs(motion.distanceM) > 0) {
        const rad = (this.bearingDeg * Math.PI) / 180
        const next = offsetLatLon(
          this.latitude,
          this.longitude,
          motion.distanceM * Math.cos(rad),
          motion.distanceM * Math.sin(rad),
        )
        this.latitude = next.latitude
        this.longitude = next.longitude
      }
      this.speedMps = Math.abs(motion.speedMps)
      if (this.headingMode === 'follow') this.headingDeg = this.bearingDeg
      this.stepFixClock(dtMs)
    } else {
      this.speedMps = 0
      this.stepFixClock(dtMs)
    }

    if (this.headingMode === 'spin' && this.spinDegPerSec !== 0) {
      this.headingDeg = normalizeDeg(this.headingDeg + this.spinDegPerSec * dtS)
    }

    this.stepHeadingClock(dtMs)
  }

  apply(control: WorldControl): void {
    switch (control.type) {
      case 'gps-mode': {
        const previousActive = this.gpsActive
        this.gpsMode = control.mode
        if (control.mode === 'weak' && control.accuracyM != null) {
          this.weakAccuracyM = clamp(control.accuracyM, 21, 500)
        }
        if (control.mode === 'live' && control.accuracyM != null) {
          this.liveAccuracyOverrideM = clamp(control.accuracyM, 1, 500)
        }
        if (previousActive !== this.gpsActive) this.emit(this.worldStateMessage())
        if (this.gpsMode === 'live' || this.gpsMode === 'weak') {
          this.fixClockMs = 0
          this.emit({ type: 'fix', fix: this.buildFix() })
        }
        return
      }
      case 'accuracy': {
        if (this.gpsMode === 'weak') {
          this.weakAccuracyM = clamp(control.accuracyM, 21, 500)
        } else {
          this.liveAccuracyOverrideM = clamp(control.accuracyM, 1, 500)
        }
        if (this.gpsMode === 'live' || this.gpsMode === 'weak') {
          this.fixClockMs = 0
          this.emit({ type: 'fix', fix: this.buildFix() })
        }
        return
      }
      case 'altitude': {
        this.altitudeM = clamp(control.altitudeM, -500, 9000)
        return
      }
      case 'jitter': {
        this.jitterM = clamp(control.jitterM, 0, 200)
        return
      }
      case 'position': {
        this.moved = true
        this.latitude = clamp(control.latitude, -89.9, 89.9)
        this.longitude = clamp(control.longitude, -180, 180)
        if (this.gpsMode === 'live' || this.gpsMode === 'weak') {
          this.fixClockMs = 0
          this.emit({ type: 'fix', fix: this.buildFix() })
        }
        return
      }
      case 'jump': {
        this.moved = true
        const bearing = normalizeDeg(control.bearingDeg ?? this.bearingDeg)
        const rad = (bearing * Math.PI) / 180
        const next = offsetLatLon(
          this.latitude,
          this.longitude,
          control.meters * Math.cos(rad),
          control.meters * Math.sin(rad),
        )
        this.latitude = next.latitude
        this.longitude = next.longitude
        if (this.gpsMode === 'live' || this.gpsMode === 'weak') {
          this.fixClockMs = 0
          this.emit({ type: 'fix', fix: this.buildFix() })
        }
        return
      }
      case 'heading': {
        this.headingMode = control.mode
        if (control.mode === 'fixed' && control.headingDeg != null) {
          this.headingDeg = normalizeDeg(control.headingDeg)
          this.spinDegPerSec = 0
        } else if (control.mode === 'spin') {
          this.spinDegPerSec = clamp(control.spinDegPerSec ?? 15, -180, 180)
        } else if (control.mode === 'follow') {
          this.headingDeg = this.bearingDeg
          this.spinDegPerSec = 0
        } else {
          this.spinDegPerSec = 0
        }
        this.emitHeadingNow()
        return
      }
      case 'follow': {
        this.followTarget = control.target
        if (control.target === 'off') this.followedBoardId = null
        return
      }
      case 'reset': {
        const previousActive = this.gpsActive
        this.moved = false
        this.gpsMode = 'live'
        this.liveAccuracyOverrideM = null
        this.weakAccuracyM = DEFAULT_WEAK_ACCURACY_M
        this.altitudeM = DEFAULT_ALTITUDE_M
        this.jitterM = 0
        this.latitude = this.origin.latitude
        this.longitude = this.origin.longitude
        this.speedMps = 0
        this.bearingDeg = this.origin.headingDeg
        this.headingMode = 'follow'
        this.headingDeg = this.origin.headingDeg
        this.spinDegPerSec = 0
        this.followTarget = 'auto'
        this.fixClockMs = 0
        if (previousActive !== this.gpsActive) this.emit(this.worldStateMessage())
        this.emitHeadingNow()
        this.emit({ type: 'fix', fix: this.buildFix() })
        return
      }
    }
  }

  private stepFixClock(dtMs: number): void {
    if (this.gpsMode !== 'live' && this.gpsMode !== 'weak') {
      this.fixClockMs = 0
      return
    }
    this.fixClockMs += dtMs
    if (this.fixClockMs >= FIX_INTERVAL_MS) {
      this.fixClockMs %= FIX_INTERVAL_MS
      this.emit({ type: 'fix', fix: this.buildFix() })
    }
  }

  private stepHeadingClock(dtMs: number): void {
    if (this.headingMode === 'off') return
    this.headingClockMs += dtMs
    if (this.headingClockMs < HEADING_INTERVAL_MS) return
    this.headingClockMs %= HEADING_INTERVAL_MS
    const next = this.reportedHeadingDeg
    if (next == null) return
    if (
      this.lastEmittedHeadingDeg == null ||
      headingDiffDeg(this.lastEmittedHeadingDeg, next) >= HEADING_MIN_DELTA_DEG
    ) {
      this.lastEmittedHeadingDeg = next
      this.emit({ type: 'heading', headingDeg: next })
    }
  }

  private emitHeadingNow(): void {
    const next = this.reportedHeadingDeg
    this.lastEmittedHeadingDeg = next
    this.headingClockMs = 0
    this.emit({ type: 'heading', headingDeg: next })
  }

  private worldStateMessage(): WorldMessage {
    return {
      type: 'world',
      gpsActive: this.gpsActive,
      headingDeg: this.reportedHeadingDeg,
    }
  }

  private buildFix(): RecordedFix {
    const jittered = this.withJitter(this.latitude, this.longitude)
    return {
      t: 0,
      latitude: jittered.latitude,
      longitude: jittered.longitude,
      speedMps: this.speedMps,
      bearingDeg: this.bearingDeg,
      accuracyM: this.effectiveAccuracyM,
      altitudeM: this.altitudeM,
    }
  }

  private applyNoiseToFix(fix: RecordedFix): RecordedFix {
    const jittered = this.withJitter(fix.latitude, fix.longitude)
    return {
      ...fix,
      latitude: jittered.latitude,
      longitude: jittered.longitude,
      accuracyM:
        this.gpsMode === 'weak'
          ? Math.max(this.weakAccuracyM, fix.accuracyM ?? 0)
          : (this.liveAccuracyOverrideM ?? fix.accuracyM ?? DEFAULT_LIVE_ACCURACY_M),
      altitudeM: fix.altitudeM ?? this.altitudeM,
    }
  }

  private withJitter(latitude: number, longitude: number): { latitude: number; longitude: number } {
    if (this.jitterM <= 0) return { latitude, longitude }
    return offsetLatLon(
      latitude,
      longitude,
      this.gaussian() * this.jitterM,
      this.gaussian() * this.jitterM,
    )
  }

  private gaussian(): number {
    const u = Math.max(1 - this.random(), 1e-12)
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * this.random())
  }

  private emit(message: WorldMessage): void {
    for (const listener of this.listeners) listener(message)
  }
}

export interface WorldCommandContext {
  world: VirtualWorld
  apply: (control: WorldControl) => void
  resolveBoard: (idOrSlug: string) => string | undefined
}

export const WORLD_COMMANDS: Command<WorldCommandContext>[] = [
  {
    name: 'gps',
    group: 'world',
    help: 'set GPS mode: live, weak [accuracyM], lost (no fixes), or off (use OS GPS)',
    args: [
      {
        name: 'mode',
        hint: 'live|on|weak|lost|off',
        values: () => ['live', 'weak', 'lost', 'off'],
      },
      { name: 'accuracy', hint: 'optional accuracy in m' },
    ],
    run: (args, ctx) => {
      const token = (args[0] ?? '').toLowerCase()
      const mode: WorldGpsMode | null =
        token === 'live' || token === 'on'
          ? 'live'
          : token === 'weak'
            ? 'weak'
            : token === 'lost'
              ? 'lost'
              : token === 'off'
                ? 'off'
                : null
      if (!mode) throw new Error('gps: expected live, on, weak, lost, or off')
      const accuracyM = args[1] != null ? num(args[1], 'gps accuracy') : undefined
      ctx.apply({ type: 'gps-mode', mode, accuracyM })
      const snap = ctx.world.snapshot()
      return mode === 'off'
        ? 'gps off (app uses OS GPS)'
        : mode === 'lost'
          ? 'gps lost (fixes paused)'
          : `gps ${mode} (±${snap.accuracyM} m)`
    },
  },
  {
    name: 'accuracy',
    aliases: ['acc'],
    group: 'world',
    help: 'set simulated GPS accuracy in meters',
    args: [{ name: 'meters', hint: '<m>', values: () => ['4', '12', '35'] }],
    run: (args, ctx) => {
      const accuracyM = num(args[0], 'accuracy')
      ctx.apply({ type: 'accuracy', accuracyM })
      return `gps accuracy ±${ctx.world.snapshot().accuracyM} m`
    },
  },
  {
    name: 'jitter',
    group: 'world',
    help: 'add Gaussian GPS noise in meters (0 to disable)',
    args: [{ name: 'meters', hint: '<m>', values: () => ['0', '3', '10'] }],
    run: (args, ctx) => {
      const jitterM = num(args[0], 'jitter')
      ctx.apply({ type: 'jitter', jitterM })
      return `gps jitter ±${ctx.world.snapshot().jitterM} m`
    },
  },
  {
    name: 'jump',
    group: 'world',
    help: 'jump rider position by meters along a bearing (default current bearing)',
    args: [
      { name: 'meters', hint: '<m>' },
      { name: 'bearing', hint: 'optional degrees' },
    ],
    run: (args, ctx) => {
      const meters = num(args[0], 'jump')
      const bearingDeg = args[1] != null ? num(args[1], 'bearing') : undefined
      ctx.apply({ type: 'jump', meters, bearingDeg })
      const snap = ctx.world.snapshot()
      return `jumped ${meters} m to ${snap.latitude.toFixed(5)}, ${snap.longitude.toFixed(5)}`
    },
  },
  {
    name: 'pos',
    aliases: ['position', 'loc'],
    group: 'world',
    help: 'set rider latitude and longitude',
    args: [
      { name: 'lat', hint: '<latitude>' },
      { name: 'lon', hint: '<longitude>' },
    ],
    run: (args, ctx) => {
      const parts =
        args.length === 1 && args[0]?.includes(',')
          ? args[0].split(',').map((part) => part.trim())
          : args
      const latitude = num(parts[0], 'latitude')
      const longitude = num(parts[1], 'longitude')
      ctx.apply({ type: 'position', latitude, longitude })
      const snap = ctx.world.snapshot()
      return `position ${snap.latitude.toFixed(5)}, ${snap.longitude.toFixed(5)}`
    },
  },
  {
    name: 'alt',
    aliases: ['altitude'],
    group: 'world',
    help: 'set simulated GPS altitude in meters',
    args: [{ name: 'meters', hint: '<m>' }],
    run: (args, ctx) => {
      const altitudeM = num(args[0], 'alt')
      ctx.apply({ type: 'altitude', altitudeM })
      return `altitude ${ctx.world.snapshot().altitudeM} m`
    },
  },
  {
    name: 'heading',
    aliases: ['compass'],
    group: 'world',
    help: 'set phone compass: follow (board heading), <deg>, spin [deg/s], or off (real sensor)',
    args: [
      {
        name: 'mode',
        hint: 'follow|<deg>|spin|off',
        values: () => ['follow', '0', '90', 'spin', 'off'],
      },
      { name: 'rate', hint: 'deg/s for spin' },
    ],
    run: (args, ctx) => {
      const token = (args[0] ?? '').toLowerCase()
      if (token === 'follow') {
        ctx.apply({ type: 'heading', mode: 'follow' })
        const deg = ctx.world.snapshot().headingDeg
        return deg == null
          ? 'heading follows board (paused while gps off)'
          : `heading follows board (${deg}°)`
      }
      if (token === 'off') {
        ctx.apply({ type: 'heading', mode: 'off' })
        return 'heading off (app uses real compass)'
      }
      if (token === 'spin') {
        const spinDegPerSec = args[1] != null ? num(args[1], 'spin') : 15
        ctx.apply({ type: 'heading', mode: 'spin', spinDegPerSec })
        return `heading spinning ${ctx.world.snapshot().spinDegPerSec}°/s`
      }
      const headingDeg = num(args[0], 'heading')
      ctx.apply({ type: 'heading', mode: 'fixed', headingDeg })
      const deg = ctx.world.snapshot().headingDeg
      return deg == null
        ? `heading fixed at ${normalizeDeg(headingDeg).toFixed(1)}° (paused while gps off)`
        : `heading fixed at ${deg}°`
    },
  },
  {
    name: 'follow',
    group: 'world',
    help: 'follow auto (attached board), a specific board id, or off',
    args: [{ name: 'target', hint: 'auto|off|<board>', values: () => ['auto', 'off'] }],
    run: (args, ctx) => {
      const raw = args[0]?.trim()
      if (!raw) throw new Error('follow: expected auto, off, or a board id')
      const lower = raw.toLowerCase()
      if (lower === 'auto' || lower === 'off') {
        ctx.apply({ type: 'follow', target: lower })
        return `world follow ${lower}`
      }
      const id = ctx.resolveBoard(raw)
      if (!id) throw new Error(`follow: no board ${raw}`)
      ctx.apply({ type: 'follow', target: id })
      return `world following ${id}`
    },
  },
  {
    name: 'reset',
    group: 'world',
    help: 'restore world origin, healthy GPS, and compass follow',
    args: [],
    run: (_args, ctx) => {
      ctx.apply({ type: 'reset' })
      return 'world reset'
    },
  },
]
