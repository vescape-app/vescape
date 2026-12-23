import type {
  AlertRule,
  AppSettings,
  Board,
  BoardConfigRevision,
  BoardConfigValues,
  BoardWarning,
  CompanionPresenceBoard,
  DebugRecording,
  DiagnosticStats,
  HistoryMarker,
  LocalDiagnosticEvent,
  MaintenanceState,
  MetricExclusion,
  MotorConfigValues,
  RideHistorySession,
  SyncStatusSnapshot,
  TuneProfile,
  VescFaultOccurrence,
} from 'vescape-core'

import { errorMessage } from '@/helpers/error'
import {
  MAX_DEVICE_SUMMARY_BYTES,
  MAX_REPORT_REQUEST_BYTES,
  utf8Bytes,
  type ProblemReportRequest,
} from '@/screens/report-problem/problemReportProtocol'

export const DIAGNOSTIC_EVENT_LIMIT = 500
export const BOARD_CONFIG_REVISION_LIMIT = 20
export const VESC_FAULT_LIMIT = 100

const LOCATION_SETTING_KEYS = new Set<string>([
  'lastGpsLocation',
  'lastGpsLatitude',
  'lastGpsLongitude',
  'directionPointLatitude',
  'directionPointLongitude',
])
const SECRET_SETTING_KEY = /token|secret|password|credential|apikey/i

export interface DeviceInfo {
  appVersion: string | null
  appBuild: string | null
  updateId: string | null
  updateChannel: string | null
  platform: string
  osVersion: string
  locale: string | null
  timeZone: string | null
}

export interface BundleSources {
  device: () => DeviceInfo
  diagnosticStats: () => Promise<DiagnosticStats>
  maintenance: () => MaintenanceState
  syncStatus: () => Promise<SyncStatusSnapshot>
  accountId: () => string | null
  permissions: () => Promise<Record<string, boolean> | null>
  companionPresenceBoards: () => Promise<CompanionPresenceBoard[]>
  lastSentryEventId: () => string | null
  settings: () => Promise<AppSettings>
  diagnosticEvents: (limit: number) => Promise<LocalDiagnosticEvent[]>
  boards: () => Promise<Board[]>
  alertRules: (boardId: string) => Promise<AlertRule[]>
  alertPresets: (boardId: string) => Promise<Record<string, string>>
  boardConfigValues: (boardId: string) => Promise<BoardConfigValues | null>
  motorConfigValues: (boardId: string) => Promise<MotorConfigValues | null>
  boardConfigRevisions: (boardId: string, limit: number) => Promise<BoardConfigRevision[]>
  tuneProfiles: (boardId: string) => Promise<TuneProfile[]>
  boardWarnings: () => Promise<BoardWarning[]>
  vescFaults: () => Promise<VescFaultOccurrence[]>
}

export interface BundleOptions {
  includeDiagnosticEvents: boolean
  includeAppSettings: boolean
  includeBoards: boolean
}

export interface RideBundleEntry {
  ride: RideHistorySession
  markers: HistoryMarker[]
  exclusions: MetricExclusion[]
  filename: string
}

export interface CollectedBundle {
  bundle: Record<string, unknown>
  deviceSummary: Record<string, unknown>
}

export function scrubAppSettings(settings: AppSettings): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(settings).filter(
      ([key]) => !LOCATION_SETTING_KEYS.has(key) && !SECRET_SETTING_KEY.test(key),
    ),
  )
}

export function compactRide({ ride, markers, exclusions, filename }: RideBundleEntry) {
  return {
    id: ride.id,
    filename,
    boardId: ride.boardId,
    boardName: ride.boardName,
    startAtMs: ride.startAtMs,
    endAtMs: ride.endAtMs,
    movingStartAtMs: ride.movingStartAtMs,
    movingEndAtMs: ride.movingEndAtMs,
    blockCount: ride.blockCount,
    sampleCount: ride.sampleCount,
    gpsPointCount: ride.gpsPointCount,
    preciseGpsPointCount: ride.preciseGpsPointCount,
    distanceM: ride.distanceM,
    maxSpeedKmh: ride.maxSpeedKmh,
    avgSpeedKmh: ride.avgSpeedKmh,
    maxTempMosfet: ride.maxTempMosfet,
    maxTempMotor: ride.maxTempMotor,
    maxDuty: ride.maxDuty,
    batteryUsedWh: ride.batteryUsedWh,
    batteryRegenWh: ride.batteryRegenWh,
    boundaryBefore: ride.boundaryBefore,
    weather: ride.weather,
    markers,
    exclusions,
  }
}

class SectionErrors {
  readonly errors: Record<string, string> = {}

  async read<T>(name: string, run: () => Promise<T> | T): Promise<T | null> {
    try {
      return await run()
    } catch (error) {
      this.errors[name] = errorMessage(error, 'Unavailable')
      return null
    }
  }
}

export async function collectBundle(
  sources: BundleSources,
  options: BundleOptions,
  nowMs: number,
): Promise<CollectedBundle> {
  const sections = new SectionErrors()
  const device = sources.device()
  const stats = await sections.read('diagnosticStats', sources.diagnosticStats)
  const settings = await sections.read('settings', sources.settings)
  const boards = await sections.read('boards', sources.boards)
  const presenceBoards = await sections.read('companionPresence', sources.companionPresenceBoards)

  const bundle: Record<string, unknown> = {
    schemaVersion: 1,
    collectedAtMs: nowMs,
    always: {
      device: { ...device, deviceModel: stats?.runtime.deviceModel ?? null },
      accountId: await sections.read('accountId', sources.accountId),
      maintenance: await sections.read('maintenance', sources.maintenance),
      sync: await sections.read('sync', sources.syncStatus),
      companionPresence: {
        enabled: settings?.companionPresenceEnabled ?? null,
        boardCount: presenceBoards?.length ?? null,
      },
      permissions: await sections.read('permissions', sources.permissions),
      lastSentryEventId: await sections.read('lastSentryEventId', sources.lastSentryEventId),
      boardCount: boards?.length ?? null,
      diagnosticStats: stats,
    },
  }

  if (options.includeDiagnosticEvents) {
    bundle.diagnosticEvents = await sections.read('diagnosticEvents', () =>
      sources.diagnosticEvents(DIAGNOSTIC_EVENT_LIMIT),
    )
  }

  if (options.includeAppSettings) {
    bundle.appSettings = {
      settings: settings ? scrubAppSettings(settings) : null,
      alerts: await Promise.all(
        (boards ?? []).map(async (board) => ({
          boardId: board.id,
          rules: await sections.read(`alertRules.${board.id}`, () => sources.alertRules(board.id)),
          presets: await sections.read(`alertPresets.${board.id}`, () =>
            sources.alertPresets(board.id),
          ),
        })),
      ),
    }
  }

  if (options.includeBoards) {
    bundle.boards = {
      boards: await Promise.all(
        (boards ?? []).map(async (board) => ({
          board,
          boardConfig: await sections.read(`boardConfig.${board.id}`, () =>
            sources.boardConfigValues(board.id),
          ),
          motorConfig: await sections.read(`motorConfig.${board.id}`, () =>
            sources.motorConfigValues(board.id),
          ),
          configRevisions: await sections.read(`configRevisions.${board.id}`, () =>
            sources.boardConfigRevisions(board.id, BOARD_CONFIG_REVISION_LIMIT),
          ),
          tuneProfiles: await sections.read(`tuneProfiles.${board.id}`, () =>
            sources.tuneProfiles(board.id),
          ),
        })),
      ),
      boardWarnings: await sections.read('boardWarnings', sources.boardWarnings),
      vescFaults: await sections.read('vescFaults', async () =>
        (await sources.vescFaults()).slice(0, VESC_FAULT_LIMIT),
      ),
    }
  }

  bundle.errors = sections.errors

  return {
    bundle,
    deviceSummary: deviceSummary(device, stats),
  }
}

export function withAttachedData(
  bundle: Record<string, unknown>,
  { rides, debugRecordings }: { rides: RideBundleEntry[]; debugRecordings: DebugRecording[] },
): Record<string, unknown> {
  return {
    ...bundle,
    ...(rides.length > 0 ? { rides: rides.map(compactRide) } : {}),
    ...(debugRecordings.length > 0
      ? {
          debugRecordings: debugRecordings.map(({ name, createdAt, sizeBytes }) => ({
            name,
            createdAt,
            sizeBytes,
          })),
        }
      : {}),
  }
}

function deviceSummary(device: DeviceInfo, stats: DiagnosticStats | null) {
  const summary = {
    appVersion: device.appVersion,
    appBuild: device.appBuild,
    updateId: device.updateId,
    platform: device.platform,
    osVersion: device.osVersion,
    deviceModel: stats?.runtime.deviceModel ?? null,
    locale: device.locale,
    timeZone: device.timeZone,
    freeDiskBytes: stats?.storage.freeDiskBytes ?? null,
    dbBytes: stats?.database.dbBytes ?? null,
  }
  if (utf8Bytes(JSON.stringify(summary)) > MAX_DEVICE_SUMMARY_BYTES) {
    throw new ReportTooLargeError()
  }
  return summary
}

export class ReportTooLargeError extends Error {
  constructor() {
    super('The report data is too large to send')
  }
}

const requestBytes = (request: ProblemReportRequest) => utf8Bytes(JSON.stringify(request))

export function fitRequest(request: ProblemReportRequest): ProblemReportRequest {
  let fitted = request
  while (requestBytes(fitted) > MAX_REPORT_REQUEST_BYTES) {
    const shrunk = shrinkBundle(fitted.bundle)
    if (!shrunk) throw new ReportTooLargeError()
    fitted = { ...fitted, bundle: shrunk }
  }
  return fitted
}

function shrinkBundle(bundle: Record<string, unknown>): Record<string, unknown> | null {
  const events = bundle.diagnosticEvents
  if (Array.isArray(events) && events.length > 0) {
    return {
      ...bundle,
      diagnosticEvents: events.slice(0, Math.floor(events.length / 2)),
      truncated: { ...(bundle.truncated as object), diagnosticEvents: true },
    }
  }
  const boards = bundle.boards as { boards?: { configRevisions?: unknown[] | null }[] } | undefined
  if (boards?.boards?.some((entry) => (entry.configRevisions?.length ?? 0) > 0)) {
    return {
      ...bundle,
      boards: {
        ...boards,
        boards: boards.boards.map((entry) => ({ ...entry, configRevisions: [] })),
      },
      truncated: { ...(bundle.truncated as object), configRevisions: true },
    }
  }
  return null
}
