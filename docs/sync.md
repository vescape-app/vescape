# Cloud Sync

Native-owned, offline-first, bidirectional sync of durable app data between local SQLite and the
Vescape server. Local riding, recording, history, and tuning never require sign-in or network
access; when a **Vescape Account** has a provisioned **Device Token**, native sync incrementally
uploads local changes and pulls changes other phones made, in the background while the app or ride
service is alive. Sync doubles as an automatic
off-phone backup; the local `.zip` export in **Settings → Database** is the separate, manual
Backup.

## Sync Tiers

Synced tables split into three tiers (`SyncTier` in `SyncTables`):

- **Core**: `app_settings`, `boards`, `board_settings`, `board_warnings`, `alerts`,
  `tune_profiles`, `board_config_schemas`, `board_config_revisions`, `accessories`,
  `accessory_brake_light`, `accessory_capability_settings`, `accessory_ground_clearance`, and
  core-target `sync_actions`. Core syncs once signed in, on any network, unless the Rider turned
  sync off (`syncOff`); `syncWifiOnly` does not gate it.
- **Places** (opt-in, off by default): `places` and the `place` `sync_actions`. Places sync only
  while `syncPlacesEnabled` is on. They are small, so `syncWifiOnly` does not gate them, and they
  pull while a ride is being recorded.
- **Rides** (opt-in, off by default): `favorites`, `telemetry_chunks`,
  `ride_track_chunks`, `ride_track_points`, `telemetry_minute_buckets`, `telemetry_markers`, `diagnostic_events`,
  `vesc_fault_occurrences`, `vesc_fault_captures`, `vesc_fault_capture_samples`, and the
  `favorite` and `telemetryRange` `sync_actions`. Rides sync only while
  `syncRidesEnabled` is on, and wait for Wi-Fi on other networks when `syncWifiOnly` is on.

Older apps sent and pulled Places as `privacyZones` rows and `privacyZone` deletes in the rides
tier. The server still accepts those and folds them into `places`, and its `tier=rides` pages keep
serving them so older apps keep decoding their pages. This app ignores both on rides pages and reads
Places only from the places tier.

Turning sync off stops every upload and pull on this phone, for every tier. Changes keep counting
as pending and upload once sync is turned back on; nothing on the server is deleted (see
[Deleting the server copy](#deleting-the-server-copy)). Activity
reports `off` while signed in with sync off.

Each pass uploads the tiers allowed right now: core always, Places while `syncPlacesEnabled` is on,
and rides while rides are on and not held for Wi-Fi. Turning Places or rides off stops future
uploads only; it never deletes server data, and changes made while off upload once the tier is
turned back on.

### Deleting the server copy

**Settings → Sync → ⋯** deletes what the server holds for the account (`DELETE /api/sync?scope=`),
in one of three scopes (`SyncDeleteScope`): `rides` (the rides tier), `places` (the Places tier) or
`all` (every tier). The order is fixed:

1. Signed out or offline: the call fails and nothing changes.
2. The matching switch turns off and is persisted before the request: `syncRidesEnabled` for
   `rides`; `syncPlacesEnabled` for `places`; `syncOff`, `syncRidesEnabled`, `syncPlacesEnabled`
   and `syncLastSyncedAtMs` for `all`. A drain can therefore
   never upload into a copy that is being deleted.
3. Rows of the deleted tiers become pending again, including ones pulled from another phone, so
   turning sync back on uploads everything this phone has. Unsent `sync_actions` stay, so earlier
   deletions still reach the server.
4. The request runs while activity reports `deleting`.

If the request fails the switch stays off and the rider can repeat the delete. Data on the phone is
never touched. Other phones are not told: their own sync stays on, they keep what they have, and
they upload only their new changes.

Pending volume and activity follow the tiers:

- Places or rides off: that tier's rows are excluded from `pendingRows`/`pendingBytes`, and
  activity is `upToDate` once the enabled tiers have synced.
- Rides on, `syncWifiOnly` on, not on Wi-Fi: core and Places still sync; afterwards activity is
  `waitingForWifi` with the held rides rows and bytes as pending.
- Rides on and allowed on this network: every enabled tier syncs and counts as pending.
- Diagnostic Events never count towards `pendingRows`/`pendingBytes`, activity or
  `lastSyncedAtMs`. They upload with the next drain, so waiting ones alone leave sync `upToDate`.

The server sets a minimum app version for sync. An older app gets `426` on every upload and pull:
sync pauses with a message to update, nothing local changes, and sync resumes from the same cursors
after the update. The rest of the app keeps working, and deleting server data stays available.

Server storage and ingest rules live in
[`vescape-server/docs/adr/0021-backup-stores-sealed-telemetry-chunks.md`](../../vescape-server/docs/adr/0021-backup-stores-sealed-telemetry-chunks.md).
The shared wire fixture tested by both repositories is
[`modules/vescape-core/shared/sync-batch-contract.json`](../modules/vescape-core/shared/sync-batch-contract.json).

## Ownership & Architecture

Native owns the full sync pipeline on both platforms (`@parity` paired under
`modules/vescape-core/android/.../sync/` and `modules/vescape-core/ios/sync/`):

- **`SyncCoordinator`**: singleton lifecycle owner. Runs the serialized drain loop, watches
  network transitions, responds to credential/database lifecycle hooks (`onCredentialProvisioned`,
  `onCredentialCleared`, `teardownForAccountDeletion`, `onDatabaseReplaced`), persists phone-local
  sync preferences, and publishes `SyncStatusSnapshot` to listeners.
- **`SyncEngine`**: pure pass state machine. Reads pending rows via `SyncSource`, packs a
  byte-budgeted **Sync Batch** (`SyncBatchBuilder`), posts to `POST /api/sync`, classifies HTTP
  outcomes (`SyncPolicy`), and commits cursor advances only after server acceptance (unknown table
  keys in `accepted` are ignored). Its pull pass
  fetches one `GET /api/sync/pull` page, validates it (ignoring unknown table keys in `rows` and
  unknown `target` values in `deleteActions`), and hands it to `SyncPullApplier`.
- **`SyncPullFanOut`**: turns a pull's `mutatedTables` into native reloads and `AppDataChanged`
  events; see [Pull Loop](#pull-loop).
- **`SyncStore`**: SQLite adapter (Room on Android, GRDB on iOS) for `sync_binding`,
  `sync_cursors`, `sync_actions`, pending counts/byte estimates, and dependency-ordered row reads.
- **`SyncPullApplier`**: writes one decoded **Sync Pull** page (`SyncPullPage`, contract in
  [`modules/vescape-core/shared/sync-pull-contract.json`](../modules/vescape-core/shared/sync-pull-contract.json))
  into the local database; see [Pull Applier](#pull-applier).

JS never reads sync tables directly and never constructs upload batches. JS subscribes to
`onSyncStatusChange` (bootstrapped in `src/bootstrap/syncStatusSync.ts` into
`useSyncStatusStore`), renders status/progress in the Settings Drawer, Settings Trigger, and
**Settings → Sync**, and sends rider intents over the bridge.

## Sequences, Cursors & Actions

- **Monotonic `sync_seq`**: SQLite triggers allocate the next global sequence on insert/update for
  mutable synced tables (and on insert for `board_config_schemas`); append-only tables
  (`ride_track_points`, `telemetry_markers`, `diagnostic_events`, `board_config_revisions`,
  `vesc_fault_capture_samples`, `sync_actions`) advance by their monotonic row `id`.
- **Sync Cursors (`sync_cursors`)**: One `uploaded_seq` high-water mark per synced table, except
  `sync_actions`, which keeps one cursor per tier lane: `sync_actions` for core targets,
  `sync_actions_places` for Places targets and `sync_actions_rides` for rides targets. Each lane
  advances and prunes only its own rows, so a held action never blocks another lane and is never
  dropped by it; unknown future targets fall
  into the core lane. Cursors
  advance inside a `DatabaseReplacementFence` check so a mid-flight database restore discards any
  in-flight batch's cursor commit instead of corrupting the restored database. Unowned telemetry
  and track chunks, track points, and minute buckets (`board_key IS NULL` / `board_id = ''`) are intentionally
  excluded from sync; their cursors advance past them.
- **Sync Actions (`sync_actions`)**: Explicit Rider deletions (entities or Favorite-trimmed
  `telemetryRange` deletes) append typed actions in the same SQLite transaction as the local
  delete. Local retention sweeps (such as `diagnostic_events` pruning) never write `sync_actions`
  and wait for the `diagnostic_events` cursor while a **Sync Binding** is active.
- **Sync Binding (`sync_binding`)**: Ties local cursors and actions to `(account_id, server_base_url)`.
  Each new binding gets a fresh random `replica_id` (UUID v4), exposed as `SyncBinding.replicaId`.
  Switching Accounts (or deleting an Account) clears `sync_binding`, `sync_pull_cursors`,
  `sync_actions`, `syncLastSyncedAtMs`, `syncRidesEnabled`, `syncPlacesEnabled`, and
  `syncRidesBannerDismissed`, forgets every chunk base, and
  advances every push cursor in `sync_cursors` to the current local high-water mark without
  re-arming existing or previously pulled rows, preventing Account A's local data from uploading to
  Account B while requiring fresh rides and Places opt-in consent. It also marks buffered
  `ride_track_points` as `pulled`, so packing them later does not upload them. Local `.zip` database restore clears
  `sync_binding`, `sync_cursors`, `sync_pull_cursors`, `sync_actions`, and `syncLastSyncedAtMs`,
  and re-arms `sync_seq = 0` / `pulled = 1` rows (preserving `updated_at`) so the restored data
  uploads cleanly and pulls from the start. Chunk bases are cleared too.
- **Upload Cadence & Telemetry Sealing**: While telemetry recording is active, `SyncCoordinator`
  wakes on `RIDE_INTERVAL_MS` (30 s) to upload live `ride_track_points`,
  `telemetry_minute_buckets`, `telemetry_markers`, and `diagnostic_events`. Per
  [ADR-0045](adr/0045-telemetry-chunks-replace-sealed-frames.md), recording never seals chunks;
  `MaintenanceRunner` (`telemetryStorage`) seals closed minutes into `telemetry_chunks` after the
  ride closes, packs `ride_track_points` into `ride_track_chunks`
  ([ADR-0065](adr/0065-ride-tracks-are-packed-into-minute-chunks.md)), and notifies
  `SyncCoordinator` once, when the run stops. An uploaded track chunk replaces that minute's live
  points on the server; points sent again after it are dropped. When idle,
  `SyncCoordinator` wakes on `IDLE_INTERVAL_MS` (5 min) or immediately on local writes.
- **Pulled Ride summaries**: Because chunks arrive after a ride's live buckets, a phone can hold
  another phone's `telemetry_minute_buckets` without the telemetry behind them. Ride summaries
  never deletes or overwrites a bucket for a `(minute, Board)` without local frames or chunks, and
  writes buckets only on change, so it cannot re-stamp a pulled bucket and win last-writer-wins
  with a degraded copy. A pull that writes `telemetry_chunks` or `ride_track_chunks` calls
  `MaintenanceRunner.invalidateRideSummaries` so those minutes are rebuilt from the chunks; see
  [History § Maintenance Jobs](history.md#maintenance-jobs).

## Pull Loop

Every request carries the binding's `replica_id` in the `Vescape-Sync-Replica` header, on both
`POST /api/sync` and `GET /api/sync/pull`, so the server never hands a phone its own writes back.

- **Drain order**: one drain pushes until nothing is pending, then pulls the core tier page by page
  until `hasMore` is `false`, then the Places tier, then the rides tier. If the pull merged minutes
  that now have to upload, the drain pushes again (see [Minute chunks](#minute-chunks)). Places are pulled while
  `syncPlacesEnabled` is on. Rides are pulled only while `syncRidesEnabled` is on, Wi-Fi is
  available when `syncWifiOnly` is on, and no ride is being recorded. Each row in
  `sync_pull_cursors` stores `readable`, the comma-separated list of table wire names and
  `delete:<target>` entries the app understood when advancing `after_seq`. If an app update adds a
  new readable table or delete target to a tier, `readPullCursor` returns `0` so that tier is
  re-pulled from the start.
- **When a pull is due**: credential provisioned, app foreground, network reconnect,
  `setSyncPlacesEnabled(true)`, `setSyncRidesEnabled(true)` and `setSyncWifiOnly(false)` (when
  rides become pullable), the end of a recording, a chunk conflict,
  `triggerSync()`, and the 5-minute idle timer. Requested pulls count as behind for status; the
  idle-timer pull does not.
- **Failures** reuse the push classification in `SyncPolicy`: transient failures (including
  timeouts on the 60 s sync transfer budget) back off and adaptively halve the push byte budget or
  pull row limit until a pass succeeds, `401` pauses for `authentication`, and a malformed page or
  a `nextSeq` behind the cursor pauses for `protocol`. A page that hits a replaced database or a
  changed binding writes nothing, leaves the cursors where they were, and ends the drain.
- **Fan-out** (`SyncPullFanOut`) runs after each applied page:
  - `app_settings` reloads telemetry, watch, and alert settings and the reroute distance, and calls
    `MaintenanceRunner.onSettingChanged` for each pulled key.
  - Boards, Board settings and alerts reload alert rules and the active Board's data.
  - `places` reloads the recorder's active Privacy Zones.
  - `telemetry_chunks` and `ride_track_chunks` call `MaintenanceRunner.invalidateRideSummaries`, which clears the job's
    done state right away but holds the rebuild until the drain ends (`onSyncDrained`), so a long
    pull rebuilds once.
  - History tables (chunks, track points, minute buckets, markers, Favorites) call
    `notifyHistoryChanged`.
  - Each touched scope emits `AppDataChanged` (`settings`, `boards`, `alerts`, `tuneProfiles`,
    `privacyZones`, `accessories`, `boardWarnings`, `vescFaults`, `boardConfigRevisions`), which
    `src/bootstrap/appDataSync.ts` maps to store reloads. Native accessory managers keep their
    in-memory state; only the JS list reloads.
- **Diagnostics**: a drain that moved data writes one `sync_finished` Diagnostic Event with its
  outcome as `phase` (`completed`, `offline`, `serverUnreachable`, `paused`, `failed`,
  `interrupted`), `uploaded_rows`, `downloaded_rows`, `requests`, `failed_requests` and
  `duration_ms`. An outage is written once, and so is the recovery from it. Uploaded Diagnostic
  Events do not count as moved data, otherwise each event would cause the next one. Completed
  drains are not written while riding, where sync runs every 30 s.

## Pull Applier

`SyncPullApplier.apply(page, fenceTicket, binding, nowMs)` applies one page in a single write
transaction inside the `DatabaseReplacementFence`. A replaced database, or a `sync_binding` whose
`(account_id, server_base_url)` no longer matches, writes nothing and returns `applied = false`.
Otherwise it returns `appliedRows` and the `mutatedTables` that changed, which the caller uses to
invalidate derived data such as Ride summaries.

- **Trigger suppression**: the applier sets `sync_sequences.pull_active = 1` for the transaction
  and resets it to `0` before commit. Every sync trigger is guarded by `pull_active`, so pulled
  writes never allocate a `sync_seq`, re-stamp `updated_at`, or append `sync_actions`; pulled
  mutable rows are stored with `sync_seq = 0` and never echo back on upload.
- **Write order and conflicts**: tables are written in dependency order (Boards first). Except for
  [minute chunks](#minute-chunks), mutable rows upsert with last-writer-wins on `updated_at`, and ties go to the server (`>=`).
  A pulled Fault Occurrence that wins still keeps the latest `last_observed_at` and the earliest `cleared_at` of
  both rows, so it cannot reopen a fault. The merged row has `sync_seq = 0` like any pulled row, so a local
  clear the server lacks is uploaded only with the row's next local change.
  `board_config_schemas` and `board_config_revisions` insert only if absent.
- **Place presets**: only one Home and one Work Place may exist (`idx_places_preset`). A pulled
  Home or Work Place with another id replaces an older local Place of the same preset, without a
  `place` delete action, and is skipped when the local one is newer, so the newer Place wins on
  every phone.
- **Boards**: rows that reference an unknown Board create a placeholder Board (`updated_at = 0`,
  soft-deleted) that a later pulled Board row replaces, keeping its key. Phone hardware ids
  (`boards.ble_id`, `accessories.device_id`) are never pulled.
- **Append-only rows** (`ride_track_points`, `telemetry_markers`, `vesc_fault_capture_samples`)
  dedupe on their natural keys and are stored with `pulled = 1`; upload and pending counts read only
  `pulled = 0`, so they never echo. `diagnosticEvents` are never applied.
- **Ride Track Chunks**: after a page's rows are written, local points whose exact fix time is in
  their minute's chunk are deleted, whichever of the two arrived first. A chunk that cannot be
  decoded removes nothing.
- **Deletes**: entity deletes apply only when the local row's `updated_at <= deletedAt`.
  `telemetryRange` deletes reuse the local Favorite-trimmed range delete without queueing an
  upload in `sync_actions`.
- **Pull Cursors (`sync_pull_cursors`)**: one `after_seq` per tier, advanced to the page's
  `nextSeq` in the same transaction as the rows.

## Minute Chunks

A `telemetry_chunks` or `ride_track_chunks` row holds one minute of one Board, and two phones (or a
phone and a watch) can each hold a different part of it. Sync keeps both parts: a stored minute is
only overwritten by a phone that had already seen it.

- **Base**: `base_updated_at` is the `updated_at` of the server version the local row was built on,
  `NULL` when none is known. A chunk is **dirty** when `sync_seq > 0` and `base_updated_at` differs
  from `updated_at` (`SyncSchema.dirtyChunkSql`, the one definition used by push, pull and pruning).
  Only dirty chunks upload.
- **Server support**: a server that understands bases answers every push and pull with
  `chunkBase: true`. The phone remembers the last answer as the `chunk_base` row of `sync_sequences`:
  `1` supported, `0` not supported, no row unknown. An Account switch, a new server or a restore makes it
  unknown again. While it is unknown, chunks wait and count as pending; the next push or pull response of
  any tier settles it. When supported, chunks are sent with `baseUpdatedAt`. When not, bases are
  not sent and a pull replaces a minute with the newest version. Chunks uploaded that way get no base,
  so they are merged, not replaced, once the server gains support. A `400` on a batch with bases
  makes the phone ask the server again with one small pull; if support is gone it retries without bases
  instead of pausing. A probe that fails for its own reason backs off or pauses for that reason.
- **Push**: `baseUpdatedAt` is the base, or `null`. The server writes the chunk when its own version is
  that base and otherwise lists it in `chunkConflicts`. Every other uploaded chunk gets the uploaded
  `updated_at` as its base in the cursor transaction, matched on row id and uploaded base, so an edit
  made during the request stays dirty. A conflicting chunk keeps its base and is not sent again
  until a pull has merged it. Malformed conflicts, or conflicts for chunks that were not sent, pause
  for `protocol`.
- **Pull**: a clean minute with a base is replaced by whatever the server has now, even with an older
  clock; without a base the newest `updated_at` wins. A dirty minute is merged by time: every sample of both parts is
  kept and the pulled one wins on equal times. Buffered telemetry frames of the minute are sealed first
  (see [External chunk ingest](history.md#external-chunk-ingest)); track points still buffered are packed
  later and upload like any edit. If the result equals the pulled samples the pulled payload is stored
  as it is and the minute is clean. Otherwise the result is stored with the pulled base and a new
  `sync_seq`, and uploads in the same drain.
- **Deletes**: samples inside a known `telemetryRange` delete never come back through a merge. Known
  ranges are the local actions and the pulled ones, each clamped to `min(endMs, deletedAt)` and
  trimmed by Favorites. A range stays in `sync_actions`, without uploading again, until a rides
  pull reaches its last page and no dirty chunk overlaps the range; pulled ranges are kept with a
  negative `id`, which no upload cursor reaches. When a range deletes a server minute that had
  refused an upload, the server returns the range to its own phone too, so that phone uploads its part again.
  When the server deleted a whole minute, a conflicting local part outside the range is uploaded as a
  new minute.
- **Minutes that cannot merge**: an unreadable payload or unknown codec keeps the newest version. A
  merge above `MinuteChunkBlob.MAX_SAMPLES` or `MAX_MERGED_CHUNK_BYTES` is not stored: the phone keeps its
  part, the server keeps the other, and the pull continues.
- **Interrupted pulls**: `sync_pull_cursors.has_more` marks a rides pull that stopped between pages.
  Until it finishes, chunks wait and count as pending; other rides rows still upload.
- **Bounded follow-ups**: each pull caused only by a conflict and each push caused by a merge takes one of
  `SyncFollowUpBudget.MAX_PER_WINDOW` slots per `IDLE_INTERVAL_MS`. Without a slot the work waits for the
  next scheduled drain, so phones that keep changing the same minute, or a faulty server, cannot
  keep a drain running. `triggerSync()` resets the slots.

Limits: an app version without bases still overwrites with the newest version; both GPS fixes stay when a
phone and a watch part meet only through sync, because the 5 s precedence applies to ingest alone; and
a restored backup does not know trims made after it. A late watch transfer can bring back samples of a
partly deleted minute once the range has been forgotten.

## Phone-Local Preferences

Phone-local `app_settings` keys are never uploaded or pulled (`SyncActionLog.isLocalOnlyAppSetting`,
`SyncStore`, and `SyncPullApplier`): every key starting with `maintenanceJob.`, `wear`,
`externalBatteryDevice.` or `externalIngest.`, plus `audioSource`, `autoCloseDelayMinutes`, `autoCloseEnabled`, `autoConnect`,
`companionPresenceCooldownMinutes`, `companionPresenceEnabled`, `directionPointLatitude`,
`directionPointLongitude`, `lastGpsLocation`, `lastGpsLatitude`, `lastGpsLongitude`, `legalPolicy`, `navigationPath`,
`selectedBoardId`, `telemetryPollRateHz`, and the sync preferences below:

- `syncOff` (boolean, default `false`): when `true`, native neither uploads nor pulls on this
  phone and activity reports `off`. Stored inverted so phones without the key keep syncing. Kept
  across Account switch.
- `syncRidesEnabled` (boolean, default `false`): turns on the rides tier on this phone. Cleared
  on Account switch (along with `syncRidesBannerDismissed`) so a newly signed-in Account always
  gives explicit rides opt-in consent.
- `syncPlacesEnabled` (boolean, default `false`): turns on the Places tier on this phone. The v60
  migration copies it from `syncRidesEnabled`, so phones that already synced rides (which then
  carried Privacy Zones) keep syncing Places. Cleared on Account switch.
- `syncWifiOnly` (boolean, default `false`): when `true`, native waits for Wi-Fi before uploading
  or pulling the rides tier. Core and Places are never gated. When rides are enabled and held for Wi-Fi,
  activity reports `waitingForWifi` and `syncLastSyncedAtMs` is not stamped until rides also sync.
- `syncRidesBannerDismissed` (boolean, default `false`): set when the rider deletes the server copy or
  dismisses the Settings Drawer's "Never lose a ride or place" banner, which shows while signed in
  with rides or Places off and turns both on. Cleared on Account switch.
- `syncLastSyncedAtMs` (epoch ms): when this phone last finished a full drain (push drained and
  every enabled tier pulled, including rides when enabled). Cleared on Account switch and local
  restore.

## Native ↔ JS Bridge Contract

Exposed on `VescapeSync` (`modules/vescape-core/src/index.ts`, `VescapeSyncModule.kt`,
`VescapeSyncModule.swift`):

- `getSyncStatus(): Promise<SyncStatusSnapshot>`: refreshes and returns current snapshot.
- `triggerSync(): Promise<void>`: clears backoff, resumes non-auth pauses, requests a pull, and
  wakes the loop.
- `setSyncEnabled(enabled: boolean): Promise<SyncStatusSnapshot>`: persists `syncOff` as the
  inverse, requests a pull when turned on, refreshes status, notifies listeners, and wakes the loop.
- `setSyncWifiOnly(enabled: boolean): Promise<SyncStatusSnapshot>`: persists `syncWifiOnly`,
  refreshes status, notifies listeners, and wakes the loop.
- `setSyncRidesEnabled(enabled: boolean): Promise<SyncStatusSnapshot>`: persists
  `syncRidesEnabled`, refreshes status, notifies listeners, and wakes the loop.
- `setSyncPlacesEnabled(enabled: boolean): Promise<SyncStatusSnapshot>`: persists
  `syncPlacesEnabled`, requests a pull when turned on, refreshes status, notifies listeners, and
  wakes the loop.
- `deleteSyncServerCopy(scope: 'rides' | 'places' | 'all'): Promise<SyncStatusSnapshot>`: turns the matching
  sync off, then deletes that scope from the server; rejects when signed out, offline, or the
  request fails (§ Deleting the server copy).
- `onSyncStatusChange`: emits `SyncStatusSnapshot` (`activity`, `pauseReason`, `pendingRows`,
  `pendingBytes`, `uploadedRows`, `totalRows`, `downloadedRows`, `lastSyncedAtMs`, `wifiOnly`,
  `syncEnabled`, `ridesSyncEnabled`, `placesSyncEnabled`, `syncing`). `downloadedRows` counts rows pulled this session;
  `lastSyncedAtMs` reads `syncLastSyncedAtMs`. `syncing` stays `true` for a whole drain, push and
  pull alike, across its intermediate batches, pages and shrink retries, and turns `false` only
  when the drain stops (all synced, waiting, paused, failed, or stopped).

`SyncActivity` values: `signedOut`, `off`, `deleting`, `upToDate`, `pending`, `syncing`, `waitingForWifi`, `offline`,
`serverUnreachable`, `paused`.
`upToDate` and `waitingForWifi` require both the push drained and no requested pull outstanding;
an outstanding requested pull reports `syncing`, because it is about to run.
`syncing` otherwise means a drain is running. `pending` means rows wait for the next drain and
nothing is running, for example between the 30 s drains of a ride.
`serverUnreachable` means the phone is online but the last request got no answer or a retryable
error (network failure, 5xx, 409, 429), and work is still outstanding. The loop retries by itself;
activity is `syncing` during each attempt and the status clears on success or `triggerSync()`. A
local database failure also backs off but never reports `serverUnreachable`.
`SyncPauseReason` values: `authentication`, `protocol`, `rowTooLarge`.
