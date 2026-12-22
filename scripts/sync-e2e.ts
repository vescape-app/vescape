import { mkdirSync } from 'fs'
import { join, resolve } from 'path'
import { version } from '../package.json'
import { applicationId } from '../src/config/appVariant.ts'
import { adb, isAppRunning } from './lib/androidUiE2e.ts'
import { listAdbDevices, pickDevice } from './lib/devices.ts'
import { E2eSession } from './lib/e2eSession.ts'
import { maestroCommand } from './lib/maestro.ts'
import type { E2eAccount } from './lib/publicRideAccounts.ts'
import { SYNC_PRIMARY_ACCOUNT, SYNC_SECOND_ACCOUNT } from './lib/syncE2eAccounts.ts'
import {
  checkSyncServerCheckout,
  favoriteDeletionViolations,
  phoneLocalSettingLeaks,
  planFavoriteDeletion,
  readPhoneDatabase,
  syncE2eDatabaseUrl,
  syncE2eServerRoot,
  shiftChunkPayload,
  SyncServer,
  waitFor,
  type ChunkSpan,
  type SyncRow,
  type SyncTier,
} from './lib/syncE2e.ts'
import { waitForApp } from './phone-e2e.ts'
import { startServer, type VirtualHubServer } from './virtual-board/server.ts'

const ROOT = resolve(import.meta.dir, '..')
const BOARD_ID = 'e2e-sync-board'
const VIRTUAL_BOARD_ID = 'vb:e2e-vesc-board'
const TUNE_NAME = 'E2E Sync Tune'
const ZONE_ID = 'e2e-sync-zone'
const WIFI_ZONE_ID = 'e2e-sync-wifi-zone'
const SWITCH_ZONE_ID = 'e2e-sync-after-switch'
const REPLICA_ID = 'e2e-second-replica'
const OBSERVER_REPLICA_ID = 'e2e-observer-replica'
const REPLICA_BOARD_ID = 'e2e-replica-board'
const REPLICA_ZONE_ID = 'e2e-replica-zone'
const REPLICA_FAVORITE_ID = 'e2e-replica-favorite'
const DOOMED_ZONE_ID = 'e2e-sync-doomed-zone'
const REPLICA_SHIFT_MS = -2 * 24 * 60 * 60_000
const SERVER_TABLES = [
  'appSettings',
  'boards',
  'boardSettings',
  'tuneProfiles',
  'places',
  'favorites',
  'telemetryChunks',
  'rideTrackChunks',
  'rideTrackPoints',
  'telemetryMinuteBuckets',
  'telemetryMarkers',
  'diagnosticEvents',
]
const RIDE_MS = 4 * 60_000
const SEAL_WAIT_MS = 70_000

const args = Bun.argv.slice(2)
const deviceFlag = args.indexOf('--device')
if (deviceFlag >= 0 && !args[deviceFlag + 1]) throw new Error('--device requires a name or serial')
const artifacts = join(ROOT, '.expo', 'sync-e2e', new Date().toISOString().replaceAll(':', '-'))
mkdirSync(artifacts, { recursive: true })

const session = new E2eSession(process.env)
const env = session.env
const signal = session.abort.signal
const interrupt = () => session.abort.abort(new Error('Sync E2E interrupted'))
process.on('SIGINT', interrupt)
process.on('SIGTERM', interrupt)

const step = (message: string) => console.log(`\nSync E2E: ${message}`)
const fail = (message: string): never => {
  throw new Error(message)
}
const asserted = <T>(value: T | null | undefined | false, message: string): T =>
  value === null || value === undefined || value === false ? fail(message) : value

async function ensureDatabase(url: string) {
  const name = new URL(url).pathname.slice(1)
  const admin = new URL(url)
  admin.pathname = '/postgres'
  const sql = new Bun.SQL(admin.toString())
  try {
    const existing = await sql`SELECT 1 FROM pg_database WHERE datname = ${name}`
    if (existing.length === 0) await sql.unsafe(`CREATE DATABASE "${name.replaceAll('"', '""')}"`)
  } catch (error) {
    fail(
      `Sync E2E needs a reachable local Postgres for ${url} (${error instanceof Error ? error.message : String(error)}). Start it (brew services start postgresql@17) or set SYNC_E2E_DATABASE_URL to a *_e2e database.`,
    )
  } finally {
    await sql.close()
  }
}

let serial = ''
let hub: VirtualHubServer | null = null
let syncServer: SyncServer

async function phone<T>(read: Parameters<typeof readPhoneDatabase<T>>[2]): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await readPhoneDatabase(serial, applicationId, read)
    } catch (error) {
      if (attempt >= 3) throw error
      await Bun.sleep(1000)
    }
  }
}
const phoneSetting = (key: string) =>
  phone(
    (db) =>
      db
        .query<{ value_json: string }, [string]>(
          'SELECT value_json FROM app_settings WHERE key = ?',
        )
        .get(key)?.value_json ?? null,
  )
const phoneBinding = () =>
  phone(
    (db) =>
      db
        .query<{ account_id: string; server_base_url: string; bound_at: number }, []>(
          'SELECT account_id, server_base_url, bound_at FROM sync_binding WHERE id = 1',
        )
        .get() ?? null,
  )
const phoneCursorTotal = () =>
  phone(
    (db) =>
      db
        .query<{ total: number | null }, []>('SELECT SUM(uploaded_seq) AS total FROM sync_cursors')
        .get()?.total ?? 0,
  )
const phoneChunks = (table: 'telemetry_chunks' | 'ride_track_chunks' = 'telemetry_chunks') =>
  phone((db) =>
    db
      .query<ChunkSpan, []>(
        `SELECT minute_start_ms AS minuteStartMs, first_at_ms AS firstAtMs, last_at_ms AS lastAtMs FROM ${table} ORDER BY minute_start_ms`,
      )
      .all(),
  )
const phoneCount = (table: string) =>
  phone(
    (db) =>
      db.query<{ count: number }, []>(`SELECT COUNT(*) AS count FROM ${table}`).get()?.count ?? 0,
  )

const phoneBoardRows = (table: string, boardId: string) =>
  phone(
    (db) =>
      db
        .query<{ count: number }, [string]>(
          `SELECT COUNT(*) AS count FROM ${table} WHERE board_key = (SELECT key FROM boards WHERE id = ?)`,
        )
        .get(boardId)?.count ?? 0,
  )
const phoneHasId = (table: string, id: string) =>
  phone(
    (db) =>
      db.query<{ id: string }, [string]>(`SELECT id FROM ${table} WHERE id = ?`).get(id) !== null,
  )

const rows = (table: string, account: E2eAccount = SYNC_PRIMARY_ACCOUNT) =>
  syncServer.rows(account, table)
const serverChunks = async (table: 'telemetryChunks' | 'rideTrackChunks' = 'telemetryChunks') =>
  (await rows(table)).map((row) => ({
    minuteStartMs: Number(row.minuteStartMs),
    firstAtMs: Number(row.firstAtMs),
    lastAtMs: Number(row.lastAtMs),
  }))
const hasRow = (list: SyncRow[], field: string, value: unknown) =>
  list.some((row) => row[field] === value)

async function wifi(enabled: boolean) {
  await adb(serial, 'shell', 'svc', 'wifi', enabled ? 'enable' : 'disable')
  step(`emulator Wi-Fi ${enabled ? 'enabled' : 'disabled'}`)
}

let flowRuns = 0
async function flow(name: string, vars: Record<string, string> = {}) {
  step(`flow ${name}`)
  flowRuns += 1
  await session.run(
    await maestroCommand(
      '--device',
      serial,
      'test',
      '--test-output-dir',
      join(artifacts, `${String(flowRuns).padStart(2, '0')}-${name}`),
      '-e',
      `APP_ID=${applicationId}`,
      '-e',
      `METRO_PORT=${env.E2E_METRO_PORT}`,
      ...Object.entries(vars).flatMap(([key, value]) => ['-e', `${key}=${value}`]),
      `e2e/sync/${name}.yaml`,
    ),
    10 * 60_000,
  )
}

const seedQuery = (params: Record<string, string | number>) =>
  new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)])).toString()
const seed = (params: Record<string, string | number>) => flow('_seed', { SEED: seedQuery(params) })

async function board(line: string) {
  const port = asserted(hub, 'Virtual Hub is not running').server.port
  const response = await fetch(
    `http://127.0.0.1:${port}/api/boards/${encodeURIComponent(VIRTUAL_BOARD_ID)}/command`,
    {
      method: 'POST',
      body: JSON.stringify({ line }),
      headers: { 'Content-Type': 'application/json' },
    },
  )
  if (!response.ok) fail(`Virtual Board command "${line}" answered ${response.status}`)
}

async function assertAbsent(label: string, check: () => Promise<boolean>) {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    signal.throwIfAborted()
    if (await check()) fail(`${label} reached Postgres while it should have been held back`)
    await Bun.sleep(2000)
  }
}

async function twoTierOptIn() {
  step('Scenarios 1+2: Two-Tier opt-in, core syncs on cellular while rides stay on the phone')
  await wifi(false)
  await flow('01-core-sync', {
    SEED: seedQuery({ flow: 'sync-entities', board: BOARD_ID, tune: TUNE_NAME, zone: ZONE_ID }),
  })
  await waitFor(
    'boards, settings and tune profile in Postgres without opting in or Wi-Fi',
    async () => {
      const missing = [
        hasRow(await rows('boards'), 'id', BOARD_ID) || 'board',
        hasRow(await rows('boardSettings'), 'boardId', BOARD_ID) || 'board settings',
        (await rows('appSettings')).some(
          (row) => row.key === 'distanceUnit' && row.valueJson === '"mi"',
        ) || 'distanceUnit app setting',
        hasRow(await rows('tuneProfiles'), 'name', TUNE_NAME) || 'tune profile',
      ].filter((item) => item !== true)
      if (missing.length) throw new Error(`missing ${missing.join(', ')}`)
      return true
    },
    signal,
  )
  await assertAbsent('The Place with Places sync off', async () =>
    hasRow(await rows('places'), 'id', ZONE_ID),
  )
  await flow('02-enable-rides')
  await waitFor(
    'syncRidesEnabled in local app_settings',
    async () => (await phoneSetting('syncRidesEnabled')) === 'true',
    signal,
    30_000,
  )
  await waitFor(
    'syncPlacesEnabled in local app_settings',
    async () => (await phoneSetting('syncPlacesEnabled')) === 'true',
    signal,
    30_000,
  )
  await waitFor(
    'the Place after enabling rides and Places sync',
    async () => hasRow(await rows('places'), 'id', ZONE_ID),
    signal,
  )
  await wifi(true)
  await flow('03-wifi-only')
  await waitFor(
    'syncWifiOnly in local app_settings',
    async () => (await phoneSetting('syncWifiOnly')) === 'true',
    signal,
    30_000,
  )
  const leaks = phoneLocalSettingLeaks((await rows('appSettings')).map((row) => String(row.key)))
  if (leaks.length) fail(`Phone-local app settings reached Postgres: ${leaks.join(', ')}`)
  const binding = asserted(await phoneBinding(), 'sync_binding is empty after sync')
  if (binding.account_id !== SYNC_PRIMARY_ACCOUNT.id)
    fail(`sync_binding is bound to ${binding.account_id}`)
  if ((await phoneCursorTotal()) <= 0) fail('sync_cursors did not advance')
  step('core synced first, rides followed the opt-in; phone-local keys stayed on the phone')
}

async function wifiGate() {
  step('Scenario 4 + restart: Places ignore the Wi-Fi-only rides hold across a restart')
  await wifi(false)
  await flow('04-restart-without-wifi', {
    SEED: seedQuery({ flow: 'sync-zone', zone: WIFI_ZONE_ID, name: 'E2E Wi-Fi Zone' }),
  })
  await waitFor(
    'the Place without Wi-Fi while Wi-Fi only is on',
    async () => hasRow(await rows('places'), 'id', WIFI_ZONE_ID),
    signal,
  )
  await wifi(true)
  await flow('_synced')
}

async function rideTelemetry() {
  step('Scenario 3: mid-ride live telemetry upload and post-ride chunk sealing')
  const cursorsBefore = await phoneCursorTotal()
  await flow('05-connect')
  await board('mode live; mount; ride 20')
  const rideStartedAt = Date.now()
  await waitFor(
    'live ride track points and minute buckets uploaded mid-ride',
    async () => {
      const trackPoints = await rows('rideTrackPoints')
      const buckets = await rows('telemetryMinuteBuckets')
      if (!trackPoints.length || !buckets.length)
        throw new Error(`trackPoints=${trackPoints.length}, buckets=${buckets.length}`)
      return true
    },
    signal,
    120_000,
    5000,
  )
  step('live track points and minute buckets reached Postgres while still riding')
  await Bun.sleep(Math.max(0, RIDE_MS - (Date.now() - rideStartedAt)))
  await board('stop')
  await Bun.sleep(5000)
  await board('dismount')
  await flow('06-disconnect')
  step('waiting past rideSplitGapMinutes + seal grace before relaunching for telemetryStorage')
  await Bun.sleep(SEAL_WAIT_MS)
  await flow('_relaunch')
  await waitFor(
    'every local telemetry chunk sealed and mirrored in Postgres',
    async () => {
      const unsealed = await phoneCount('telemetry_frames')
      if (unsealed > 0) throw new Error(`${unsealed} telemetry_frames still unsealed`)
      const local = await phoneChunks()
      if (local.length < 3)
        throw new Error(`expected at least 3 sealed chunks, found ${local.length}`)
      const remote = (await serverChunks()).map((chunk) => chunk.minuteStartMs)
      const missing = local.filter((chunk) => !remote.includes(chunk.minuteStartMs))
      if (missing.length) throw new Error(`${missing.length} local chunks are not on the server`)
      return true
    },
    signal,
    180_000,
    5000,
  )
  await waitFor(
    'the packed Ride Track in Postgres in place of its live points',
    async () => {
      const unpacked = await phoneCount('ride_track_points')
      if (unpacked > 0) throw new Error(`${unpacked} ride_track_points still unpacked`)
      const remote = (await serverChunks('rideTrackChunks')).map((chunk) => chunk.minuteStartMs)
      const missing = (await phoneChunks('ride_track_chunks')).filter(
        (chunk) => !remote.includes(chunk.minuteStartMs),
      )
      if (!remote.length || missing.length)
        throw new Error(`${remote.length} track chunks on the server, ${missing.length} missing`)
      const points = await rows('rideTrackPoints')
      if (points.length) throw new Error(`${points.length} live track points not replaced`)
      return true
    },
    signal,
    180_000,
    5000,
  )
  const chunks = await rows('telemetryChunks')
  for (const chunk of chunks) {
    if (chunk.boardId !== BOARD_ID) fail(`telemetry chunk belongs to ${String(chunk.boardId)}`)
    if (typeof chunk.payload !== 'string' || Buffer.from(chunk.payload, 'base64').length === 0)
      fail(`telemetry chunk ${String(chunk.minuteStartMs)} has an empty payload`)
  }
  for (const table of ['telemetryMinuteBuckets', 'telemetryMarkers', 'diagnosticEvents'])
    await waitFor(`${table} rows in Postgres`, async () => (await rows(table)).length > 0, signal)
  if ((await phoneCursorTotal()) <= cursorsBefore) fail('sync_cursors did not advance during ride')
  await flow('_synced')
  step(`${chunks.length} telemetry chunks and ride tables reached Postgres`)
}

async function rangeDeletion() {
  step('Scenario 5: range deletion keeps the Favorite-pinned minute')
  const plan = planFavoriteDeletion(await phoneChunks())
  await seed({
    flow: 'sync-favorite-delete',
    board: BOARD_ID,
    from: plan.fromMs,
    to: plan.toMs,
    favoriteStart: plan.favoriteStartMs,
    favoriteEnd: plan.favoriteEndMs,
  })
  await waitFor(
    'Postgres telemetry trimmed around the Favorite',
    async () => {
      const violations = favoriteDeletionViolations(await serverChunks(), plan)
      if (violations.length) throw new Error(violations.join('; '))
      return hasRow(await rows('favorites'), 'startMs', plan.favoriteStartMs)
    },
    signal,
  )
  const phoneViolations = favoriteDeletionViolations(await phoneChunks(), plan)
  if (phoneViolations.length) fail(`Phone telemetry after deletion: ${phoneViolations.join('; ')}`)
  await waitFor(
    'the packed Ride Track trimmed around the Favorite',
    async () => {
      const violations = favoriteDeletionViolations(await serverChunks('rideTrackChunks'), plan)
      if (violations.length) throw new Error(violations.join('; '))
      return true
    },
    signal,
  )
  await flow('_synced')
}

async function boardTombstone() {
  step('Scenario 6: Board deletion tombstones without deleting history')
  const chunksBefore = (await serverChunks()).length
  await seed({ flow: 'sync-delete-board', board: BOARD_ID })
  await waitFor(
    'boards.deleted_at for the deleted Board',
    async () => (await rows('boards')).find((row) => row.id === BOARD_ID)?.deletedAt != null,
    signal,
  )
  await Bun.sleep(10_000)
  if ((await serverChunks()).length !== chunksBefore)
    fail('Board deletion removed telemetry chunks from Postgres')
  if (!hasRow(await rows('tuneProfiles'), 'name', TUNE_NAME))
    fail('Board deletion removed its tune profile from Postgres')
  await flow('_synced')
}

async function serverSeqs(): Promise<Record<SyncTier, number>> {
  const seq = async (tier: SyncTier) =>
    (await syncServer.pullAll(SYNC_PRIMARY_ACCOUNT, OBSERVER_REPLICA_ID, tier, 0)).nextSeq
  return { core: await seq('core'), rides: await seq('rides'), places: await seq('places') }
}

const replicaMinuteMs = (source: SyncRow) => Number(source.minuteStartMs) + REPLICA_SHIFT_MS
const chunklessBucketMs = (source: SyncRow) => replicaMinuteMs(source) + 60_000

function replicaBatch(source: SyncRow, nowMs: number) {
  const minuteStartMs = replicaMinuteMs(source)
  const bucketStartMs = chunklessBucketMs(source)
  const firstAtMs = Number(source.firstAtMs) + REPLICA_SHIFT_MS
  const lastAtMs = Number(source.lastAtMs) + REPLICA_SHIFT_MS
  const sampleCount = Number(source.sampleCount)
  return {
    appSettings: [
      { key: 'distanceUnit', valueJson: '"km"', updatedAt: nowMs },
      { key: 'syncWifiOnly', valueJson: 'false', updatedAt: nowMs },
    ],
    boards: [
      {
        id: REPLICA_BOARD_ID,
        name: 'E2E Replica Board',
        bleId: null,
        createdAt: nowMs,
        updatedAt: nowMs,
        deletedAt: null,
      },
    ],
    places: [
      {
        id: REPLICA_ZONE_ID,
        preset: 'custom',
        name: 'E2E Replica Zone',
        icon: 'pin',
        centerLatitudeE7: 540_000_000,
        centerLongitudeE7: 150_000_000,
        privacyZoneEnabled: false,
        privacyRadiusMeters: 500,
        createdAt: nowMs,
        updatedAt: nowMs,
      },
    ],
    favorites: [
      {
        id: REPLICA_FAVORITE_ID,
        boardId: REPLICA_BOARD_ID,
        name: 'E2E Replica Favorite',
        startMs: minuteStartMs,
        endMs: minuteStartMs + 59_999,
        createdAt: nowMs,
        updatedAt: nowMs,
        sampleCount,
        gpsPointCount: 1,
        distanceCm: null,
        movingDurationMs: 0,
        avgSpeedCentiKmh: 0,
        maxSpeedCentiKmh: 0,
        batteryUsedWhMilli: 0,
      },
    ],
    telemetryChunks: [
      {
        boardId: REPLICA_BOARD_ID,
        minuteStartMs,
        codecVersion: Number(source.codecVersion),
        sampleCount,
        firstAtMs,
        lastAtMs,
        payload: shiftChunkPayload(String(source.payload), REPLICA_SHIFT_MS),
        updatedAt: nowMs,
      },
    ],
    rideTrackPoints: [
      {
        boardId: REPLICA_BOARD_ID,
        fixAtMs: firstAtMs,
        latitudeE7: 540_000_000,
        longitudeE7: 150_000_000,
        accuracyCm: 500,
        gpsSpeedCentiMps: 0,
        bearingCentiDeg: 0,
        altitudeCm: 0,
      },
    ],
    telemetryMinuteBuckets: [
      {
        boardId: REPLICA_BOARD_ID,
        bucketStartMs,
        updatedAt: nowMs,
        sampleCount,
        firstSampleAtMs: bucketStartMs + 100,
        lastSampleAtMs: bucketStartMs + 59_900,
        sumAbsSpeedCentiKmh: 0,
        movingSpeedSampleCount: 0,
        sumMovingAbsSpeedCentiKmh: 0,
        maxAbsSpeedCentiKmh: 0,
        minBatteryVoltageMv: null,
        maxMotorCurrentAbsMa: 0,
        maxBatteryCurrentAbsMa: 0,
        batteryUsedWhMilli: 0,
        batteryRegenWhMilli: 0,
        maxDutyAbsPermille: 0,
        firstOdometerCm: null,
        lastOdometerCm: null,
        gpsPointCount: 1,
        preciseGpsPointCount: 1,
        gpsDistanceCm: 0,
        maxGpsSpeedCentiMps: null,
        maxTempMosfetDeciC: null,
        maxTempMotorDeciC: null,
        firstLatitudeE7: 540_000_000,
        firstLongitudeE7: 150_000_000,
        firstMovingAtMs: null,
        lastMovingAtMs: null,
        routePreview: null,
      },
    ],
    deleteActions: [{ target: 'place', id: DOOMED_ZONE_ID, deletedAt: nowMs }],
  }
}

function echoedReplicaRows(
  rowsByTable: Record<string, SyncRow[]>,
  bucketStartMs: number,
): string[] {
  const echoes: string[] = []
  const check = (table: string, matches: (row: SyncRow) => boolean) => {
    if ((rowsByTable[table] ?? []).some(matches)) echoes.push(table)
  }
  check('appSettings', (row) => row.key === 'distanceUnit' || row.key === 'syncWifiOnly')
  check('boards', (row) => row.id === REPLICA_BOARD_ID)
  check('places', (row) => row.id === REPLICA_ZONE_ID)
  check('favorites', (row) => row.id === REPLICA_FAVORITE_ID)
  for (const table of ['telemetryChunks', 'rideTrackChunks', 'rideTrackPoints'])
    check(table, (row) => row.boardId === REPLICA_BOARD_ID)
  check(
    'telemetryMinuteBuckets',
    (row) => row.boardId === REPLICA_BOARD_ID && Number(row.bucketStartMs) === bucketStartMs,
  )
  check('deleteActions', (row) => row.id === DOOMED_ZONE_ID)
  return echoes
}

async function twoDeviceReplica() {
  step(
    'Scenario 8: a second replica writes; the phone pulls, applies the delete, and echoes nothing',
  )
  await seed({ flow: 'sync-zone', zone: DOOMED_ZONE_ID, name: 'E2E Doomed Zone' })
  await waitFor(
    'the phone-created Place in Postgres',
    async () => hasRow(await rows('places'), 'id', DOOMED_ZONE_ID),
    signal,
  )
  await flow('_synced')
  const wifiOnlyBefore = await phoneSetting('syncWifiOnly')
  const source = asserted((await rows('telemetryChunks'))[0], 'No telemetry chunk to replicate')
  const bucketStartMs = chunklessBucketMs(source)
  const storedUpdatedAtMs = Math.max(
    0,
    ...(await rows('places'))
      .filter((row) => row.id === DOOMED_ZONE_ID)
      .map((row) => Number(row.updatedAt)),
    ...(await rows('appSettings'))
      .filter((row) => row.key === 'distanceUnit')
      .map((row) => Number(row.updatedAt)),
  )
  await syncServer.push(
    SYNC_PRIMARY_ACCOUNT,
    REPLICA_ID,
    replicaBatch(source, Math.max(Date.now(), storedUpdatedAtMs + 1_000)),
  )
  const afterSeed = await serverSeqs()
  const phoneChunklessBuckets = () =>
    phone(
      (db) =>
        db
          .query<{ count: number }, [string, number]>(
            'SELECT COUNT(*) AS count FROM telemetry_minute_buckets WHERE board_id = ? AND bucket_start_ms = ?',
          )
          .get(REPLICA_BOARD_ID, bucketStartMs)?.count ?? 0,
    )
  await seed({ flow: 'sync-now' })
  await waitFor(
    'second-replica rows pulled onto the phone',
    async () => {
      const missing = [
        (await phoneHasId('boards', REPLICA_BOARD_ID)) || 'board',
        (await phoneSetting('distanceUnit')) === '"km"' || 'distanceUnit',
        (await phoneHasId('places', REPLICA_ZONE_ID)) || 'privacy zone',
        (await phoneHasId('favorites', REPLICA_FAVORITE_ID)) || 'favorite',
        (await phoneBoardRows('telemetry_chunks', REPLICA_BOARD_ID)) > 0 || 'telemetry chunk',
        (await phoneBoardRows('ride_track_points', REPLICA_BOARD_ID)) +
          (await phoneBoardRows('ride_track_chunks', REPLICA_BOARD_ID)) >
          0 || 'track point',
        (await phoneChunklessBuckets()) > 0 || 'chunkless minute bucket',
        !(await phoneHasId('places', DOOMED_ZONE_ID)) || 'remote delete',
      ].filter((item) => item !== true)
      if (missing.length) throw new Error(`missing ${missing.join(', ')}`)
      return true
    },
    signal,
  )
  if ((await phoneSetting('syncWifiOnly')) !== wifiOnlyBefore)
    fail('A pulled syncWifiOnly overwrote the phone-local preference')
  await flow('_synced')
  await Bun.sleep(10_000)
  if ((await phoneChunklessBuckets()) === 0)
    fail('A rideSummaries rebuild removed the pulled chunkless minute bucket')
  const echoes: string[] = []
  for (const tier of ['core', 'rides', 'places'] as const)
    echoes.push(
      ...echoedReplicaRows(
        (await syncServer.pullAll(SYNC_PRIMARY_ACCOUNT, OBSERVER_REPLICA_ID, tier, afterSeed[tier]))
          .rows,
        bucketStartMs,
      ),
    )
  if (echoes.length) fail(`The phone echoed pulled rows back to Postgres: ${echoes.join(', ')}`)
  step('second-replica rows landed on the phone, the delete applied, nothing echoed back')
}

async function restoreReset() {
  step('Scenario 7a: Local DB Restore resets sync state and rebinds without duplicates')
  const before = asserted(await phoneBinding(), 'sync_binding is empty before restore')
  const countsBefore = await syncServer.counts(SYNC_PRIMARY_ACCOUNT, SERVER_TABLES)
  await seed({ flow: 'sync-restore' })
  await waitFor(
    'a fresh sync_binding after restore',
    async () => {
      const binding = await phoneBinding()
      return binding !== null && binding.bound_at > before.bound_at
    },
    signal,
  )
  if ((await phoneCount('sync_actions')) !== 0) fail('sync_actions survived the restore')
  await flow('_synced')
  const countsAfter = await syncServer.counts(SYNC_PRIMARY_ACCOUNT, SERVER_TABLES)
  for (const table of ['boards', 'tuneProfiles', 'places', 'favorites', 'telemetryChunks'])
    if (countsAfter[table] !== countsBefore[table])
      fail(`${table} changed from ${countsBefore[table]} to ${countsAfter[table]} after restore`)
}

async function accountSwitch() {
  step('Scenario 7b: Account switch prevents cross-Account upload and consent carryover')
  await seed({
    flow: 'sync-account',
    token: SYNC_SECOND_ACCOUNT.token,
    account: SYNC_SECOND_ACCOUNT.id,
  })
  await waitFor(
    'sync_binding for the second Account',
    async () => (await phoneBinding())?.account_id === SYNC_SECOND_ACCOUNT.id,
    signal,
  )
  await waitFor(
    'syncRidesEnabled and syncPlacesEnabled cleared after Account switch',
    async () =>
      (await phoneSetting('syncRidesEnabled')) !== 'true' &&
      (await phoneSetting('syncPlacesEnabled')) !== 'true',
    signal,
  )
  const primaryAfterSwitch = await syncServer.counts(SYNC_PRIMARY_ACCOUNT, SERVER_TABLES)
  await seed({
    flow: 'sync-zone',
    zone: SWITCH_ZONE_ID,
    name: 'E2E Switched Zone',
  })
  const secondBeforeConsent = await rows('places', SYNC_SECOND_ACCOUNT)
  if (secondBeforeConsent.length > 0)
    fail(`Places leaked to second Account before opt-in: ${secondBeforeConsent.length}`)
  await flow('02-enable-rides-switch')
  await waitFor(
    'only the post-switch change under the second Account',
    async () => {
      const zones = await rows('places', SYNC_SECOND_ACCOUNT)
      return (
        hasRow(zones, 'id', SWITCH_ZONE_ID) &&
        !hasRow(zones, 'id', ZONE_ID) &&
        !hasRow(zones, 'id', WIFI_ZONE_ID)
      )
    },
    signal,
  )
  await flow('_synced')
  if (hasRow(await rows('places'), 'id', SWITCH_ZONE_ID))
    fail('A change made after the Account switch reached the first Account')
  const primaryAfter = await syncServer.counts(SYNC_PRIMARY_ACCOUNT, SERVER_TABLES)
  for (const table of SERVER_TABLES)
    if (primaryAfter[table] !== primaryAfterSwitch[table])
      fail(
        `First Account ${table} changed after the switch: ${primaryAfterSwitch[table]} → ${primaryAfter[table]}`,
      )
}

try {
  await maestroCommand()
  const serverRoot = syncE2eServerRoot()
  const revision = checkSyncServerCheckout(serverRoot)
  await Bun.write(join(artifacts, 'server-revision.txt'), `${revision}\n`)
  const databaseUrl = syncE2eDatabaseUrl(process.env.SYNC_E2E_DATABASE_URL)
  await ensureDatabase(databaseUrl)
  const target = await pickDevice({
    title: 'Sync E2E phone',
    items: listAdbDevices().filter((item) => !item.isWatch),
    id: (item) => item.hardware,
    label: (item) => item.name,
    aliases: (item) => [item.serial, item.expoName],
    requested: deviceFlag < 0 ? null : args[deviceFlag + 1],
    cacheKey: 'e2e-phone',
    emptyMessage: 'No Android phone connected',
  })
  if (!target.isEmulator)
    fail('Sync E2E toggles Wi-Fi with adb and needs an Android emulator, not a physical phone')
  serial = target.serial

  const serverPort = await session.port()
  const metroPort = await session.port()
  const hubPort = await session.port()
  const serverUrl = `http://127.0.0.1:${serverPort}`
  syncServer = new SyncServer(serverUrl, version)
  Object.assign(env, {
    SYNC_E2E_SERVER_DIR: serverRoot,
    SYNC_E2E_DATABASE_URL: databaseUrl,
    SYNC_E2E_PORT: String(serverPort),
    EXPO_PUBLIC_SERVER_URL: serverUrl,
    EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY:
      process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ||
      'pk_test_ZXhhbXBsZS5jbGVyay5hY2NvdW50cy5kZXYk',
    EXPO_PUBLIC_E2E_DEVICE_TOKEN: SYNC_PRIMARY_ACCOUNT.token,
    EXPO_PUBLIC_E2E_ACCOUNT_ID: SYNC_PRIMARY_ACCOUNT.id,
    EXPO_PUBLIC_VIRTUAL_HUB_URL: `http://127.0.0.1:${hubPort}`,
    E2E_METRO_PORT: String(metroPort),
  })
  const host = session.start(
    ['bun', 'run', 'scripts/lib/syncServerHost.ts'],
    join(artifacts, 'server.log'),
  )
  await session.ready(`${serverUrl}/health`, host)
  hub = await startServer({
    port: hubPort,
    lan: false,
    recording: 'replay-thor301',
    seed: 1,
    initial: { name: 'E2E VESC Board', topology: 'direct' },
  })
  for (const port of [serverPort, hubPort])
    await adb(serial, 'reverse', `tcp:${port}`, `tcp:${port}`)
  step(
    `server ${revision} on :${serverPort}, Postgres ${new URL(databaseUrl).pathname.slice(1)}, Virtual Hub :${hubPort}, Metro :${metroPort}`,
  )
  await wifi(true)
  await adb(serial, 'shell', 'am', 'force-stop', applicationId)
  const setup = session.start([
    'bun',
    'run',
    'android',
    '--device',
    serial,
    '--port',
    String(metroPort),
  ])
  await waitForApp(metroPort, setup, signal, () => isAppRunning(serial, applicationId))

  await twoTierOptIn()
  await wifiGate()
  await rideTelemetry()
  await rangeDeletion()
  await boardTombstone()
  await twoDeviceReplica()
  await restoreReset()
  await accountSwitch()
  step(
    'passed: tier opt-in, Places without Wi-Fi, telemetry, range deletion, tombstone, two-device pull, restore, Account switch',
  )
} catch (error) {
  process.exitCode = 1
  console.error(error)
} finally {
  if (serial)
    await wifi(true).catch((error: unknown) => console.warn('Could not re-enable Wi-Fi:', error))
  await hub?.stop()
  try {
    await session.close()
  } catch (error) {
    process.exitCode = 1
    console.error('Sync E2E cleanup failed:', error)
  }
  process.off('SIGINT', interrupt)
  process.off('SIGTERM', interrupt)
  console.log(`Sync E2E artifacts: ${artifacts}`)
}
