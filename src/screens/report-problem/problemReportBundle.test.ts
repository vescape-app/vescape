import { describe, expect, test } from 'bun:test'
import type { AppSettings, Board, DiagnosticStats, RideHistorySession } from 'vescape-core'

import {
  BOARD_CONFIG_REVISION_LIMIT,
  collectBundle,
  DIAGNOSTIC_EVENT_LIMIT,
  fitRequest,
  ReportTooLargeError,
  scrubAppSettings,
  type BundleOptions,
  type BundleSources,
  withAttachedData,
} from '@/screens/report-problem/problemReportBundle'
import {
  MAX_REPORT_REQUEST_BYTES,
  utf8Bytes,
  type ProblemReportRequest,
} from '@/screens/report-problem/problemReportProtocol'

const stats = {
  database: {
    tableRowCounts: { history: 3 },
    dbBytes: 4096,
    walBytes: 0,
    shmBytes: 0,
    freelistBytes: 0,
    schemaVersion: 7,
  },
  storage: {
    debugRecordings: { fileCount: 1, bytes: 10 },
    media: { fileCount: 0, bytes: 0 },
    exports: { fileCount: 0, bytes: 0 },
    soundPacks: { fileCount: 0, bytes: 0 },
    appFiles: { fileCount: 2, bytes: 20 },
    cache: { fileCount: 0, bytes: 0 },
    freeDiskBytes: 1_000_000,
  },
  runtime: {
    deviceModel: 'Pixel 9',
    totalRamBytes: 8,
    appMemoryBytes: 4,
    isIgnoringBatteryOptimizations: true,
  },
} satisfies DiagnosticStats

const settings = {
  companionPresenceEnabled: true,
  lastGpsLocation: { latitude: 52.1, longitude: 21.0, timestamp: 1_000 },
  directionPointLatitude: 50,
  directionPointLongitude: 19,
  speedUnit: 'kmh',
  syncApiToken: 'secret',
} as unknown as AppSettings

const board = { id: 'b1', name: 'Board' } as unknown as Board

function sources(overrides: Partial<BundleSources> = {}): BundleSources {
  return {
    device: () => ({
      appVersion: '1.0.0',
      appBuild: '42',
      updateId: null,
      updateChannel: null,
      platform: 'android',
      osVersion: '35',
      locale: 'en-US',
      timeZone: 'Europe/Warsaw',
    }),
    diagnosticStats: async () => stats,
    maintenance: () => ({ jobs: [] }) as never,
    syncStatus: async () => ({ state: 'idle' }) as never,
    accountId: () => 'acct_1',
    permissions: async () => ({ bluetoothScan: true }),
    companionPresenceBoards: async () => [{}, {}] as never,
    lastSentryEventId: () => 'evt',
    settings: async () => settings,
    diagnosticEvents: async () => Array.from({ length: 3 }, (_, index) => ({ id: index })) as never,
    boards: async () => [board],
    alertRules: async () => [],
    alertPresets: async () => ({}),
    boardConfigValues: async () => ({ kp: 1 }) as never,
    motorConfigValues: async () => null,
    boardConfigRevisions: async () => [{ id: 'rev' }] as never,
    tuneProfiles: async () => [],
    boardWarnings: async () => [],
    vescFaults: async () => Array.from({ length: 150 }, (_, index) => ({ id: index })) as never,
    ...overrides,
  }
}

const allOn: BundleOptions = {
  includeDiagnosticEvents: true,
  includeAppSettings: true,
  includeBoards: true,
}
const allOff: BundleOptions = {
  includeDiagnosticEvents: false,
  includeAppSettings: false,
  includeBoards: false,
}

describe('scrubAppSettings', () => {
  test('drops saved locations and secrets and keeps preferences', () => {
    const scrubbed = scrubAppSettings(settings)
    expect(scrubbed).toEqual({ companionPresenceEnabled: true, speedUnit: 'kmh' })
  })
})

describe('collectBundle', () => {
  test('always section is present even with every toggle off', async () => {
    const { bundle, deviceSummary } = await collectBundle(sources(), allOff, 1000)

    expect(bundle.diagnosticEvents).toBeUndefined()
    expect(bundle.appSettings).toBeUndefined()
    expect(bundle.boards).toBeUndefined()
    expect(bundle.rides).toBeUndefined()
    const always = bundle.always as Record<string, unknown>
    expect(always.accountId).toBe('acct_1')
    expect(always.boardCount).toBe(1)
    expect(always.companionPresence).toEqual({ enabled: true, boardCount: 2 })
    expect((always.device as Record<string, unknown>).deviceModel).toBe('Pixel 9')
    expect(deviceSummary.deviceModel).toBe('Pixel 9')
    expect(JSON.stringify(bundle)).not.toContain('52.1')
  })

  test('toggled sections use the contract limits and scrubbed settings', async () => {
    let eventLimit = 0
    let revisionLimit = 0
    const { bundle } = await collectBundle(
      sources({
        diagnosticEvents: async (limit) => {
          eventLimit = limit
          return []
        },
        boardConfigRevisions: async (_boardId, limit) => {
          revisionLimit = limit
          return []
        },
      }),
      allOn,
      1000,
    )

    expect(eventLimit).toBe(DIAGNOSTIC_EVENT_LIMIT)
    expect(revisionLimit).toBe(BOARD_CONFIG_REVISION_LIMIT)
    const appSettings = bundle.appSettings as { settings: Record<string, unknown> }
    expect(appSettings.settings.lastGpsLocation).toBeUndefined()
    expect(appSettings.settings.syncApiToken).toBeUndefined()
    const boards = bundle.boards as { boards: unknown[]; vescFaults: unknown[] }
    expect(boards.boards).toHaveLength(1)
    expect(boards.vescFaults).toHaveLength(100)
  })

  test('a failing source is recorded and does not stop collection', async () => {
    const { bundle } = await collectBundle(
      sources({
        diagnosticStats: async () => {
          throw new Error('db locked')
        },
      }),
      allOn,
      1000,
    )

    expect(bundle.errors).toEqual({ diagnosticStats: 'db locked' })
    expect((bundle.always as Record<string, unknown>).diagnosticStats).toBeNull()
    expect(bundle.diagnosticEvents).toHaveLength(3)
  })

  test('a throwing sync source is recorded instead of aborting the report', async () => {
    const { bundle } = await collectBundle(
      sources({
        accountId: () => {
          throw new Error('keystore locked')
        },
      }),
      allOff,
      1000,
    )

    expect(bundle.errors).toEqual({ accountId: 'keystore locked' })
    expect((bundle.always as Record<string, unknown>).accountId).toBeNull()
  })

  test('ride metadata carries no GPS coordinates or route', () => {
    const ride = {
      id: 'r1',
      boardId: 'b1',
      boardName: 'Board',
      startAtMs: 0,
      endAtMs: 60_000,
      firstLatitude: 52.123,
      firstLongitude: 21.456,
      centerLatitude: 52.124,
      routePoints: [[52.125, 21.457]],
      weather: null,
    } as unknown as RideHistorySession
    const bundle = withAttachedData(
      {},
      {
        rides: [{ ride, markers: [], exclusions: [], filename: 'ride.csv' }],
        debugRecordings: [],
      },
    )

    expect(bundle.debugRecordings).toBeUndefined()
    const serialized = JSON.stringify(bundle.rides)
    expect(serialized).toContain('ride.csv')
    expect(serialized).not.toContain('52.12')
    expect(serialized).not.toContain('routePoints')
  })
})

describe('fitRequest', () => {
  const request = (bundle: Record<string, unknown>): ProblemReportRequest => ({
    source: 'app',
    category: 'other',
    message: 'x',
    contact: null,
    appVersion: null,
    platform: 'ios',
    deviceSummary: {},
    bundle,
    attachments: [],
  })
  const bigEvent = { message: 'e'.repeat(4096) }

  test('leaves a small request untouched', () => {
    const small = request({ diagnosticEvents: [bigEvent] })
    expect(fitRequest(small)).toBe(small)
  })

  test('halves Diagnostic Events until the request fits and marks it truncated', () => {
    const events = Array.from({ length: 2000 }, () => bigEvent)
    const fitted = fitRequest(request({ diagnosticEvents: events }))

    expect(utf8Bytes(JSON.stringify(fitted))).toBeLessThanOrEqual(MAX_REPORT_REQUEST_BYTES)
    expect((fitted.bundle.diagnosticEvents as unknown[]).length).toBeLessThan(events.length)
    expect(fitted.bundle.truncated).toEqual({ diagnosticEvents: true })
  })

  test('throws when nothing left can be dropped', () => {
    const blob = 'x'.repeat(MAX_REPORT_REQUEST_BYTES)
    expect(() => fitRequest(request({ blob }))).toThrow(ReportTooLargeError)
  })
})
