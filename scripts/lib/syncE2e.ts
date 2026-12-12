import { Database } from 'bun:sqlite'
import { existsSync, mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { adb } from './androidUiE2e.ts'
import type { E2eAccount } from './publicRideAccounts.ts'

const DEFAULT_DATABASE_URL = 'postgres://localhost:5432/vescape_sync_e2e'
const MINUTE_MS = 60_000

export const syncE2eServerRoot = () =>
  resolve(process.env.SYNC_E2E_SERVER_DIR ?? join(import.meta.dir, '../../../vescape-server'))

export function checkSyncServerCheckout(serverRoot: string): string {
  const missing = [
    'node_modules',
    'src/sync/routes.ts',
    'src/sync/queries.ts',
    'src/db/migrations/0030_realign_sync_schema.sql',
  ].filter((path) => !existsSync(join(serverRoot, path)))
  if (missing.length)
    throw new Error(
      `Cloud Sync E2E needs a vescape-server checkout with the realign-sync-schema work and installed dependencies at ${serverRoot} (missing: ${missing.join(', ')}). Set SYNC_E2E_SERVER_DIR or run bun install there.`,
    )
  const git = (...command: string[]) =>
    Bun.spawnSync(['git', '-C', serverRoot, ...command])
      .stdout.toString()
      .trim()
  return `${git('rev-parse', '--abbrev-ref', 'HEAD')} ${git('rev-parse', 'HEAD')}`
}

export function syncE2eDatabaseUrl(url: string | undefined): string {
  const resolved = url || DEFAULT_DATABASE_URL
  const name = new URL(resolved).pathname.replace(/^\//, '')
  if (!name.endsWith('_e2e'))
    throw new Error(
      `SYNC_E2E_DATABASE_URL points at "${name}". The Sync E2E suite drops its public schema, so it only accepts a database named *_e2e.`,
    )
  return resolved
}

const PHONE_LOCAL_SETTINGS = new Set([
  'syncWifiOnly',
  'syncRidesEnabled',
  'syncRidesBannerDismissed',
])

export function phoneLocalSettingLeaks(keys: readonly string[]): string[] {
  return keys.filter((key) => PHONE_LOCAL_SETTINGS.has(key) || key.startsWith('maintenanceJob.'))
}

export interface ChunkSpan {
  minuteStartMs: number
  firstAtMs: number
  lastAtMs: number
}

export interface FavoriteDeletionPlan {
  fromMs: number
  toMs: number
  favoriteStartMs: number
  favoriteEndMs: number
}

export function planFavoriteDeletion(chunks: readonly ChunkSpan[]): FavoriteDeletionPlan {
  const minutes = [...new Set(chunks.map((chunk) => chunk.minuteStartMs))].sort((a, b) => a - b)
  if (minutes.length < 3)
    throw new Error(
      `Range deletion needs at least 3 sealed telemetry minutes, found ${minutes.length}`,
    )
  const favoriteStartMs = minutes[Math.floor(minutes.length / 2)]
  return {
    fromMs: Math.min(...chunks.map((chunk) => chunk.firstAtMs)),
    toMs: Math.max(...chunks.map((chunk) => chunk.lastAtMs)),
    favoriteStartMs,
    favoriteEndMs: favoriteStartMs + MINUTE_MS - 1,
  }
}

export function favoriteDeletionViolations(
  chunks: readonly ChunkSpan[],
  plan: FavoriteDeletionPlan,
): string[] {
  const violations: string[] = []
  const inFavorite = (chunk: ChunkSpan) =>
    chunk.firstAtMs >= plan.favoriteStartMs && chunk.lastAtMs <= plan.favoriteEndMs
  if (!chunks.some(inFavorite))
    violations.push(`Favorite minute ${plan.favoriteStartMs} has no surviving chunk`)
  for (const chunk of chunks) {
    const deleted = chunk.firstAtMs >= plan.fromMs && chunk.lastAtMs <= plan.toMs
    if (deleted && !inFavorite(chunk))
      violations.push(`Deleted minute ${chunk.minuteStartMs} still has a chunk`)
  }
  return violations
}

export const syncTablePath = (table: string) =>
  table.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)

export type SyncRow = Record<string, unknown>

export class SyncServer {
  constructor(
    private readonly baseUrl: string,
    private readonly appVersion: string,
  ) {}

  async rows(account: E2eAccount, table: string): Promise<SyncRow[]> {
    const path = `/api/sync/${syncTablePath(table)}`
    const response = await fetch(`${this.baseUrl}${path}`, {
      headers: {
        Authorization: `Bearer ${account.token}`,
        'Vescape-App-Version': this.appVersion,
      },
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) throw new Error(`GET ${path} as ${account.nick} answered ${response.status}`)
    return ((await response.json()) as Record<string, SyncRow[] | undefined>)[table] ?? []
  }

  async counts(account: E2eAccount, tables: readonly string[]): Promise<Record<string, number>> {
    const counts: Record<string, number> = {}
    for (const table of tables) counts[table] = (await this.rows(account, table)).length
    return counts
  }
}

export async function readPhoneDatabase<T>(
  serial: string,
  packageName: string,
  read: (db: Database) => T,
): Promise<T> {
  const listing = new TextDecoder().decode(
    await adb(serial, 'shell', 'run-as', packageName, 'ls', 'databases'),
  )
  const files = new Set(listing.split(/\s+/).filter(Boolean))
  if (!files.has('vescape.db'))
    throw new Error(
      `${packageName} has no databases/vescape.db; is the development build installed?`,
    )
  const dir = mkdtempSync(join(tmpdir(), 'vescape-sync-e2e-'))
  try {
    for (const name of ['vescape.db', 'vescape.db-wal'].filter((file) => files.has(file)))
      await Bun.write(
        join(dir, name),
        await adb(serial, 'exec-out', 'run-as', packageName, 'cat', `databases/${name}`),
      )
    const db = new Database(join(dir, 'vescape.db'))
    try {
      return read(db)
    } finally {
      db.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export async function waitFor<T>(
  label: string,
  probe: () => Promise<T | null | undefined | false>,
  signal: AbortSignal,
  timeoutMs = 120_000,
  intervalMs = 3000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  let last = 'condition not met'
  while (Date.now() < deadline) {
    signal.throwIfAborted()
    try {
      const value = await probe()
      if (value !== null && value !== undefined && value !== false) return value
    } catch (error) {
      last = error instanceof Error ? error.message : String(error)
    }
    await Bun.sleep(intervalMs)
  }
  throw new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s waiting for ${label}: ${last}`)
}
