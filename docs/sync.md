# Cloud Backup (Sync)

Native-owned, offline-first upload of durable app data from local SQLite to the Vescape server.
Local riding, recording, history, and tuning never require sign-in or network access; when a
**Vescape Account** has a provisioned **Device Token**, native sync incrementally backs up local
changes in the background while the app or ride service is alive.

Server storage and ingest rules live in
[`vescape-server/docs/adr/0020-backup-stores-sealed-telemetry-chunks.md`](../../vescape-server/docs/adr/0020-backup-stores-sealed-telemetry-chunks.md).
The shared wire fixture tested by both repositories is
[`modules/vescape-core/shared/sync-batch-contract.json`](../modules/vescape-core/shared/sync-batch-contract.json).

## Ownership & Architecture

Native owns the full sync pipeline on both platforms (`@parity` paired under
`modules/vescape-core/android/.../sync/` and `modules/vescape-core/ios/sync/`):

- **`SyncCoordinator`** — singleton lifecycle owner. Runs the serialized drain loop, watches
  network transitions, responds to credential/database lifecycle hooks (`onCredentialProvisioned`,
  `onCredentialCleared`, `teardownForAccountDeletion`, `onDatabaseReplaced`), persists phone-local
  sync preferences, and publishes `SyncStatusSnapshot` to listeners.
- **`SyncEngine`** — pure pass state machine. Reads pending rows via `SyncSource`, packs a
  byte-budgeted **Sync Batch** (`SyncBatchBuilder`), posts to `POST /api/sync`, classifies HTTP
  outcomes (`SyncPolicy`), and commits cursor advances only after server acceptance.
- **`SyncStore`** — SQLite adapter (Room on Android, GRDB on iOS) for `sync_binding`,
  `sync_cursors`, `sync_actions`, pending counts/byte estimates, and dependency-ordered row reads.

JS never reads sync tables directly and never constructs upload batches. JS subscribes to
`onSyncStatusChange` (bootstrapped in `src/bootstrap/syncStatusSync.ts` into
`useSyncStatusStore`), renders status/progress in the Settings Drawer, Settings Trigger, and
**Settings → Sync**, and sends rider intents over the bridge.

## Sequences, Cursors & Actions

- **Monotonic `sync_seq`**: SQLite triggers allocate the next global sequence on insert/update for
  mutable synced tables (and on insert for `board_config_schemas`); append-only tables
  (`ride_track_points`, `telemetry_markers`, `diagnostic_events`, `board_config_revisions`,
  `vesc_fault_capture_samples`, `sync_actions`) advance by their monotonic row `id`.
- **Sync Cursors (`sync_cursors`)**: One `uploaded_seq` high-water mark per synced table. Cursors
  advance inside a `DatabaseReplacementFence` check so a mid-flight database restore discards any
  in-flight batch's cursor commit instead of corrupting the restored database. Unowned telemetry
  chunks, track points, and minute buckets (`board_key IS NULL` / `board_id = ''`) are intentionally
  excluded from cloud backup; their cursors advance past them.
- **Sync Actions (`sync_actions`)**: Explicit Rider deletions (entities or Favorite-trimmed
  `telemetryRange` deletes) append typed actions in the same SQLite transaction as the local
  delete. Local retention sweeps (such as `diagnostic_events` pruning) never write `sync_actions`
  and wait for the `diagnostic_events` cursor while a **Sync Binding** is active.
- **Sync Binding (`sync_binding`)**: Ties local cursors and actions to `(account_id, server_base_url)`.
  Switching Accounts clears `sync_binding`, `sync_cursors`, and `sync_actions`; deleting an Account
  stops sync and clears binding, cursors, and actions; local database restore clears `sync_binding`
  and `sync_cursors` so the restored data uploads cleanly.
- **Upload Cadence & Telemetry Sealing**: While telemetry recording is active, `SyncCoordinator`
  wakes on `RIDE_INTERVAL_MS` (30 s) to upload live `ride_track_points`,
  `telemetry_minute_buckets`, `telemetry_markers`, and `diagnostic_events`. Per
  [ADR-0045](adr/0045-telemetry-chunks-replace-sealed-frames.md), recording never seals chunks;
  `MaintenanceRunner` (`telemetryStorage`) seals closed minutes into `telemetry_chunks` after the
  ride closes and notifies `SyncCoordinator` to upload them automatically. When idle,
  `SyncCoordinator` wakes on `IDLE_INTERVAL_MS` (5 min) or immediately on local writes.

## Phone-Local Preferences

Two `app_settings` keys are strictly phone-local and denylisted from upload in
`SyncActionLog.isLocalOnlyAppSetting` and `SyncStore`:

- `syncWifiOnly` (boolean, default `false`) — when `true`, native waits for Wi-Fi before uploading.
- `syncChoicePrompted` (boolean, default `false`) — tracks whether the one-time Wi-Fi choice modal
  has been answered on this phone.

## Native ↔ JS Bridge Contract

Exposed on `VescapeCore` (`modules/vescape-core/src/index.ts`, `VescapeCoreModule.kt`,
`VescapeCoreModule.swift`):

- `getSyncStatus(): Promise<SyncStatusSnapshot>` — refreshes and returns current snapshot.
- `triggerSync(): Promise<void>` — clears backoff, resumes non-auth pauses, and wakes the loop.
- `setSyncWifiOnly(enabled: boolean): Promise<SyncStatusSnapshot>` — persists `syncWifiOnly`,
  refreshes status, notifies listeners, and wakes the loop.
- `markSyncChoicePrompted(): Promise<SyncStatusSnapshot>` — persists `syncChoicePrompted = true`
  and refreshes status.
- `onSyncStatusChange` — emits `SyncStatusSnapshot` (`activity`, `pauseReason`, `pendingRows`,
  `pendingBytes`, `uploadedRows`, `totalRows`, `lastUploadAtMs`, `wifiOnly`, `choicePrompted`,
  `syncing`).

`SyncActivity` values: `signedOut`, `upToDate`, `syncing`, `waitingForWifi`, `offline`, `paused`.
`SyncPauseReason` values: `authentication`, `protocol`, `rowTooLarge`.
