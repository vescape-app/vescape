# Ride History

Ride History is the persisted view of board riding after live operation ends or moves out of the current live window. It combines two independent durable streams, Telemetry Samples and the Ride Track, plus history markers and derived summaries.

## Two streams, one timeline

Position is not a column on a Telemetry Sample. The **Ride Track** is its own stream on the GPS clock, and it can outlive telemetry: a Board that drops at 20 km of a 30 km ride leaves 30 km of route and 20 km of graphs. Every read path answers that with one rule each:

- **Route** draws the whole Ride Track, including spans with no telemetry at all.
- **Graphs** stay telemetry-bound. A telemetry-less stretch is a gap, never an interpolated or carried-forward Board reading.
- **Distance** is board-odometer-based and stays that way. A longer track never grows Distance, and GPS distance is never blended into a telemetry gap. Average and top speed likewise stay board-telemetry-based, with their existing aggregation and sanitizer rules.
- **Scrubber / seek** spans the combined **Moving Window**: GPS movement extends it through GPS-only stretches, so the timeline covers the whole ride. Scrubbing into a telemetry-less stretch keeps moving the route pin and shows the graphs' gap: Board values are unavailable there, not zero.
- **Precision** is one shared read-side rule: reported horizontal accuracy of at most 20 m, identical on both platforms and independent of the Android provider. Poorer or unreported accuracy stays stored but never draws a route or evidences movement. Migrated fixes without a stored accuracy count as precise, because the old write-time gate is why they exist at all. Live GPS classification is separate and unchanged.
- **GPS movement** is the fix's own reported speed at or above the rider's movement threshold (default 3 km/h), checked after the accuracy rule. A fix with no reported speed is not movement evidence but is still a route point; movement is never derived from coordinate displacement.

All of this is precomputed natively: minute buckets carry the combined Moving Window, and a minute holding only Ride Track fixes produces its own bucket. Reads never reconstruct it.

## Ownership

Native owns durable history truth.

- JS asks native for summaries and ranges.
- Native persists board telemetry, the Ride Track, minute buckets, and markers in SQLite.
- JS renders selected history state and sends user intents such as selecting or deleting a ride.

Main files:

- Native repository: `modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/TelemetryRepository.kt`
- Native Ride paging: `modules/vescape-core/{android,ios}/telemetry/RideHistoryRepository.*`
- Native DAO: `modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt`
- Native tables: `modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/DatabaseEntities.kt`
- JS store: `src/modules/history/store/historyStore.ts`
- Ride rendering types/helpers: `src/modules/history/lib/sessions.ts`
- Map rendering: `src/screens/main/MainMap.tsx`

## Persisted Data

`telemetry_chunks` holds sealed minutes of board telemetry ([ADR-0045](./adr/0045-telemetry-chunks-replace-sealed-frames.md)), while `telemetry_frames` is the delta-encoded write buffer for unsealed minutes (no position columns). Queries merge both inside one transaction and reconstruct full samples from the nearest keyframe before the requested range.

The Ride Track is every admitted GPS fix on its own clock, with the accuracy the platform reported. `ride_track_chunks` holds its packed minutes and `ride_track_points` is the write buffer, one row per fix ([ADR-0065](./adr/0065-ride-tracks-are-packed-into-minute-chunks.md)). Queries, exports and range deletes cover both. Each references its Board by `board_key` (the local `boards.key`), not the UUID ([ADR-0028](./adr/0028-telemetry-is-keyed-on-board-id.md)). There is no recording identity table; ride boundaries are derived from the data.

`telemetry_minute_buckets` stores minute-level summaries used by history lists, keyed on `(bucket_start_ms, board_id)`. Buckets include sample counts, GPS counts, distance, speed, battery/current summaries and the combined Moving Window. A minute with Ride Track fixes and no frame still gets a bucket. VESC faults live in separate Board-owned storage and are never counted or retained by Ride History.

`telemetry_markers` stores ride boundaries and abnormal events. Current marker types include:

- `connected`: board became ready or recording was enabled.
- `app_stop`: board session stopped intentionally.
- `recording_stop`: rider pressed Stop Recording. The only marker that splits a ride.
- `disconnected`: board session stopped after disconnect.
- `gap`: long persistence gap, currently more than `90_000ms`.
- `error`: explicit board/session error.

## Ride weather

Each ride and Favorite carries the weather it was ridden in, so range can be compared against
conditions. It is an add-on, not ride data: missing or approximate weather is expected.

**Storage.** `weather_observations` holds one row per stored observation of current conditions,
keyed on the Open-Meteo `current.time` (epoch ms): whole `temperature_c`, WMO `weather_code`,
`gust_kmh` rounded to 5 km/h (null when the response omits it) and `is_day`. Rows carry no Board,
ride or coordinates, so Privacy Zones never apply. `WeatherCoordinator` stays the only source; every
successful refresh, Board connected or not, offers its conditions to the process-wide
`WeatherObservationRecorder`, which writes off the main thread:

- the first successful refresh after process launch writes a row;
- later refreshes write only when the normalized conditions (temperature, code, gust, day/night)
  differ from the newest stored row at or before them, or when that row is at least 24 h older;
- an observation timestamp already stored is the same observation and is never written again, so a
  cached API answer does not renew freshness; a failed fetch writes nothing.

Restore and Clear all go through `DatabaseReplacementFence`: a write whose observation landed before
the fence is dropped rather than reaching the replacement database. Clear all removes observations
except those a Favorite reads (inside it, or up to 24 h before its start). Backups carry the table
like any other.

**Read.** A ride's weather is the last row at or before its start plus every row inside it. The
History page reads the rows spanning the whole page once and assigns them in memory; Favorites read
their own range. Native folds the rows into `weather` on the ride/Favorite payload, each row in
effect until the next row or the ride end:

- `icon`: the native `weatherIcon()` slug with the most time in the ride; the night form when most of
  that time had `is_day = 0`. Five minutes of rain in a two-hour sunny ride shows sun.
- `minTemperatureC`/`maxTemperatureC`, `maxGustKmh`, and `rainMinutes` (time under a rain, drizzle
  or storm code).

A start row older than 24 h does not apply; with no other row inside the ride, `weather` is null.

**Display.** The ride card date line and the list row show the icon and temperature, one value when
the spread is under 3 °C (`14°C`) and a range otherwise (`8–20°C`). The ride stats bar adds
temperature, max gust and rain minutes (when above zero). Units follow the rider's unit setting.
Nothing renders without weather.

## Recording Rules

A Ride Recording is started by a Board, and captures both streams: board telemetry while the Board is connected, and the Ride Track for as long as the recording is open.

Standalone GPS may update live map state but should not create a Ride Recording.

## History Loading

`historyStore.loadInitial()` loads:

- summary from `getTelemetrySummary()`
- latest live-detail buckets from `getTelemetryHistory({ limit: 100 })`
- ten complete rides from `getRideHistoryPage({ limit: 10 })`

Older pages use native's opaque `nextCursorBeforeMs`. A page boundary is always before a complete
Ride, never through an arbitrary minute bucket. Native concatenates the precomputed bucket route
segments for list thumbnails, so JS neither groups buckets nor loads raw tracks per row.

### Ride History Filter

The History list filters by date (This month, Previous month, or a custom range picked
with the system date picker) by Board, and by weather. No Board selected means all Boards. Weather tiles judge the Ride weather summary in groups: sky (Clear, Cloudy,
Rain = 5+ rain minutes, Snow, Storm), temperature (Cold = low ≤ 5 °C, Hot = high ≥ 28 °C), Windy
(gust ≥ 40 km/h), and Night (mostly after dark). Picks in one group are alternatives, picked groups
must all hold, so Rain + Cold finds cold rainy rides. A ride without a summary meets none. The filter lives in
memory only (`historyFilterStore`): it lasts while the app runs and resets on restart.

Native owns the filtered query. Every ride page read passes `{fromMs, toMs, boardIds, weather}`, so paging
keeps working with a filter on, and `countRideHistory` counts the same filter without loaded rows.
Rides group first and filter after, since another Board's buckets still decide where a ride splits;
a ride matches by its start. Favorites are fully loaded, so the Favorites tab applies the same match
in JS. The rides list shares the store, so the History drawer's Last rides follow the filter too.

### Maintenance Jobs

History reads stay precomputed. Bringing old summaries up to date with the current app is
the job of **Maintenance Jobs**, which native runs by itself. There is no Rebuild history button.

- **Declaration.** `MAINTENANCE_JOBS` in `MaintenanceJobs.kt` and `maintenanceJobs` in
  `MaintenanceJobs.swift` list every job in run order. A job declares a `version`, the setting keys
  its output depends on (`inputKeys`, normalized by `inputs`), and `requiresNetwork`.
- **Done state.** A job is done when the `app_settings` row `maintenanceJob.<id>` holds its
  fingerprint `version|inputs`, e.g. `2|moving=300`. Anything
  else is stale. A done job costs one row read. Fingerprints travel with backups, so restoring an
  older backup makes its jobs stale again. There is no progress cursor: a run that stops early
  restarts from zero, and the missing fingerprint is the only obligation, except for the Ride
  summaries dirty range below. A job
  may own its done state instead (`hasWork`, `begin`, `complete`); Ride weather does, with a
  watermark. Telemetry storage and Cleanup record completion for the process launch and database generation.
- **Runner.** `MaintenanceRunner` runs stale jobs one at a time, in declaration order, on one
  low-priority thread or queue. A failed or waiting job does not block the next. It checks after
  launch (10 s after startup), when the network comes back (network jobs only), 3 s after the last
  change to an input setting (a running pass is cancelled and restarted with the new values), when
  a skipped active ride closes, and after Restore or Clear all.
  The full Ride summaries rebuild also stays `pending` from the first synced page with telemetry until
  that sync stops, then runs once; the other jobs and a dirty range keep running.
- **Restore and Clear all.** Every job write is a chunk under `DatabaseReplacementFence`. A fence
  waits for the in-flight chunk, and the next chunk of a run that started before it stops the run.
  The runner then checks again against the resulting database, also when the restore failed.
- **Active ride.** A job never touches the ride that may still be recording. That is
  every sample, on any Board and either stream, chained back from the newest one by gaps shorter
  than `rideSplitGapMinutes`, while the newest is younger than that gap. A run that had to skip it
  returns without its fingerprint and the runner checks again once the gap has passed, or on the
  next launch.
- **State.** `getMaintenanceState()` and `onMaintenanceState` carry each job's status (`pending`,
  `running`, `done`, `waitingForNetwork`, `failed`), progress, last run, duration and last error,
  plus a `historyRevision` bumped at most every 3 s after committed chunks and pulled history. JS re-reads open history
  pages and Favorites on a new revision. Failures are reported to Sentry; start, chunk, finish and
  cancel leave breadcrumbs and log lines. Every run also writes a `maintenance_job` Diagnostic Event
  when it stops: `phase` (`completed`, `deferred`, `cancelled`, `failed`), `job`, the `reason` it
  started, `done`, `total`, `duration_ms` and any error.
- **Upload.** Rows written by Telemetry storage and Ride summaries wake sync once, when the run stops.
- **UI.** A running job takes over the Settings button (database icon and progress ring, below
  update and backup) and replaces the drawer Storage cell's size with its progress. A failed job
  puts a warning dot on the Storage cell; waiting for network does not. The Database screen lists
  every job.

**Telemetry storage** (`telemetryStorage`) runs first, once per launch and database generation,
including after Restore or Clear all. It alone seals closed buffer minutes, first telemetry, then
the Ride Track, each oldest first and 30 minutes per fenced transaction. Recording only appends
frames and fixes, so rides recorded since the last launch stay buffered until the next launch or
database replacement. Progress counts minutes in the run snapshot. Open minutes stay buffered; a
possibly recording ride defers the job. Failed minutes stay readable and the run completes, so later
triggers do not loop over them. A new launch or database replacement retries them and any later
leftovers. The job clears the obsolete backlog marker, and Restore and Clear all clear its
completion state.

**Cleanup** (`cleanup`) runs last, once per launch and database generation, including after
Restore or Clear all. Its ordered cleanup steps currently retain 30 days of Diagnostic Events
(deleting in fenced batches of 5,000 and rechecking for a possibly recording ride before each batch).
While a sync binding exists and rides sync (`syncRidesEnabled`) is enabled, an aged Diagnostic Event is only deleted once the `diagnostic_events`
row in `sync_cursors` has passed its id. A hard cap of 100,000 Diagnostic Events trims the oldest
rows regardless of binding. Cleanup never records Sync Actions: it only touches tables without a
Sync Action target, and Clear Diagnostic Events stays local. The steps also retain the newest
200 Board Config Revisions per Board while removing Board Config Schemas no revision or Last Known
Board Config Values row references, and 90 days of `external_ingest_batches` rows. Recording defers the job until ride closure. A failed step
reports its error and allows later steps to run; the job stays failed without a completion
fingerprint.

**Ride summaries** follows Telemetry storage. Its inputs are the Metric Sanitizer settings. It rebuilds
minute buckets, exclusion ranges and route previews oldest first, one transaction per owned chunk:
whole minutes, half-open `[from, to)`, at most one clock hour. Inside the transaction it reads the
frames and Ride Track of the chunk, plus read-only context from the previous chunk: each Board's
delta chain and free-spin state, and the last precise fix (dropped when a ride deletion removed
them). It then replaces the chunk's buckets and the chunk's
portion of every exclusion range, keeping portions outside it. Rebuilt ranges are plain inserts and
never merge across a chunk edge, so rebuilding twice gives identical rows. History stays complete
throughout: a mix of old and new hours, never a missing ride.

A bucket is only rebuilt from telemetry this phone holds. The rebuild deletes or replaces a
`(minute, Board)` bucket only when that minute has local frames or Telemetry Chunks; a bucket with
samples and no local telemetry, such as one pulled from another phone before its chunks arrive,
stays exactly as stored even when local Ride Track covers the minute. A bucket is written only when
its values change, so an unchanged rebuild leaves `sync_seq` and `updated_at` alone. Ride summaries
does not watch the chunk table: whoever writes Telemetry Chunks or Ride Track Chunks outside
recording, such as a rides pull, calls `MaintenanceRunner.invalidateRideSummaries`. It clears the
fingerprint, restarts a running Ride summaries run, and triggers a pass that rebuilds the pulled
minutes from their chunks. `MaintenanceRunner.notifyHistoryChanged` bumps `historyRevision` for
other pulled history rows.

**Dirty range.** An external chunk ingest rebuilds only the minutes it changed. The ingest transaction
stores `maintenanceJob.rideSummaries.dirtyRange` in `app_settings` as `from|to|token` (half-open whole
minutes), and unions it with a range that is still pending. The row survives a restart, and Clear all
and Restore treat it like the rest of the database it describes.

- The range runs during a sync hold and never publishes the job's fingerprint: a held or stale full
  rebuild is still owed, and the job reads `pending` until it has run. When a full rebuild is due as
  well, the range runs first.
- It waits only for a recording in progress, not for the active ride gap, so an ingested closed ride
  is summarized at once. A range that had to wait runs when the recording ends.
- Each window (at most one clock hour) warms up from the stored history before it: free-spin state
  from the last point where it settles (at once when the Board was silent for more than 15 s before its
  first sample in the window), and the last precise fix. Past the end, the rebuild continues
  until free spin settles and also covers the next first precise fix of each Board. The result equals a
  full rebuild, and buckets outside it are untouched.
- The last window clears the range and rewinds Ride weather in the same transaction, only when the
  token is still the one the run started with. An ingest during the rebuild writes a new token, so its
  range stays pending.
- Rider Month Stats are sent after that transaction, never from the ingest itself, because they are
  computed from the rebuilt buckets. The send covers every calendar month the windows touch plus the start and end
  months of each ride that overlaps them. A range that was deferred, interrupted or superseded sends
  nothing. These months, like those of a finished recording, are stored in the app's preferences until each is
  uploaded or already matches what the server has. Every later send includes them, also within the hour that
  limits foreground sends. After a failed upload they wait 5 minutes, except for newly added months, which are
  tried once right away. Months recorded while signed out, or when the credential cannot be read, belong to the
  next account that sends; after that they stay with it, also when that account cannot go online.

**Ride weather** (`rideWeather`, network) fills `weather_observations` for past ride days that
have no usable weather under the Ride weather read and 24-hour freshness rule: rides from before
weather was stored and rides recorded offline. Its `app_settings` row holds a watermark,
`version|doneThroughMs`, not a fingerprint. Rides ending at or before it are settled; every trigger
scans only closed rides after it, so a done job costs one bounded query and a version bump rescans
all history once.
A dirty range that finishes pulls the watermark back to the start of its first minute and writes a new
rewind token. A pass publishes its watermark only while the watermark and token are the ones it read,
and otherwise starts again, so a running pass cannot settle a day it has not seen. A missing watermark
stays missing.

- **Candidates.** Each UTC day a closed derived ride touches is a candidate when that part of the
  ride has no usable weather and has a precise Ride Track fix. Days without GPS never are. A
  midnight-crossing ride checks both days. Earlier same-day weather (an offline evening ride after
  a live morning refresh) is enough.
- **Fetch.** One representative fix per day (its first precise fix); days grouped by 0.1° area;
  one request per area and window of at most 14 days, one at a time. Hourly
  `temperature_2m`, `weather_code`, `wind_gusts_10m`, `is_day` as UTC unix time from the
  historical forecast API, or the ERA5 archive API for days before 2022. Days before 1940 are a
  permanent miss. Null samples are dropped, duplicates keep the first.
- **Write.** Each area's response is filtered to its own days and ride spans: the fresh hour at or
  before the ride start plus the hours inside it, change-only against the previous sample. One
  transaction per window rechecks eligibility first, so a live row committed during the request
  wins and live rows are never overwritten.
- **Outcomes.** Fetched rows, or a validated 4xx, settle the day. A transport failure, 408, 429,
  5xx, an unparseable body, or no data for a day under 7 days old is temporary: the watermark stops
  before that ride (later rides may still be filled), the run backs off (1 min doubling to 1 h, at
  least `Retry-After`; a 429 stops the run) and retries while online, and network-back retries as
  well. Offline it shows waiting for network, without a warning.
- **Fencing.** The watermark only advances inside fenced chunks, and the HTTP call is cancelled
  with the run, so Restore or Clear all mid-fetch leaves no late rows or watermark.

Open-Meteo's free API is for non-commercial use; the licensing position must be confirmed before
this ships.

Retired one-shot jobs and their keys may be removed once the Release Policy minimum supported version
is past the version that shipped them. Ride summaries is not one-shot: sanitizer changes must keep
rebuilding history.

### External chunk ingest

`ExternalChunkIngest` merges what another device, such as a standalone watch, recorded for this phone:
Telemetry Chunks, Ride Track Chunks, markers, Fault Occurrences with their captures, Board Warning findings, and
the last battery and odometer. It is separate from `SyncPullApplier`: ingested rows are
new local history and the stored sample wins, while a pulled minute replaces the local one unless that
has changes the server has not seen, in which case both are merged and the pulled sample wins (see
[Sync § Minute Chunks](sync.md#minute-chunks)). On Android, `WatchBatchReceiver` receives Wear OS
batches over Wear `ChannelClient` (`/standalone/batch`) and invokes `ExternalChunkIngest`.

- **Admission.** The caller takes `transferTicket()` when the transfer arrives and passes it to `ingest`
  with the `StandaloneRideBatch`. Every result is a `BatchAck`:

  | Status      | Meaning                                                                                                                                                                             |
  | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `committed` | Stored, now or by an earlier delivery. The only status that lets the sender delete its copy                                                                                         |
  | `staged`    | Kept on the phone's disk until it can be merged                                                                                                                                     |
  | `fenced`    | From before a Clear all or Restore. The sender discards it                                                                                                                          |
  | `rejected`  | The batch itself is bad: unknown codec version, unreadable payload, a sample outside its minute, or an ID, marker, size or time Sync could not upload. Sending it again cannot help |
  | `blocked`   | The batch is good but a local minute cannot take it: the stored one is unreadable, or the merge would exceed `MinuteChunkBlob.MAX_SAMPLES` or `MAX_MERGED_CHUNK_BYTES`              |

  A fault of another Board, a warning payload that is not a JSON object, and a battery or odometer that is
  not a usable number are `rejected` too, as is any of their times outside `0..MAX_SYNC_WIRE_MS`.

  `rejected` and `blocked` write nothing. If the batch can be neither merged nor staged, `ingest` throws and
  sends no ack, so the sender keeps its copy.

- **Clock.** The batch's own `clockOffsetMs` is applied to every timestamp and samples are regrouped into
  phone minutes before anything else reads them.
- **Privacy Zones.** The merge reads the enabled zones in its own transaction. A Telemetry Sample whose nearest
  incoming fix is at most 15 s away (inclusive) and inside a zone is dropped; a tie between a fix inside and
  one outside drops it. Then all fixes inside a zone are dropped. A sample with no incoming fix within
  15 s is kept, as in a phone recording. The same filter runs before a batch is durably staged, so in-zone
  data never reaches staged storage or device backups; while a Wear OS channel transfer streams in,
  `WatchBatchReceiver` buffers raw bytes in a bounded temporary file under `noBackupFilesDir`, deletes
  it immediately in `finally`, and sweeps any orphaned temp files from a killed process at startup.
  Faults, captures, warnings and Board stats carry no position and are not filtered.
- **Ledger.** `external_ingest_batches` records each batch ID as `committed` or `fenced`, in the merge
  transaction. A repeated ID gets the recorded answer and merges nothing, also after a restart. Rows survive
  Clear all, or a lost ack would let a resend bring cleared rides back. Cleanup deletes them after 90 days.
- **Epoch.** The ticket is `externalIngest.epoch`, a random phone-local value in `app_settings`. Clear all
  replaces it in its own transaction and Restore replaces it in the restored database, so data received
  earlier is fenced even if the process dies right after.
- **Staging.** `ExternalBatchStaging` keeps a batch that arrives during a recording or a storage failure as
  one file under the current epoch, outside device backups. It drains when a recording ends, at app launch,
  when storage recovers, and after any batch is committed. Each drained batch reports its final `BatchAck` through
  `ExternalChunkIngest.onAck`. A blocked batch stays staged and is tried again on the next drain. Clear all
  and Restore delete files of other epochs while they hold `DatabaseReplacementFence` and record their IDs as
  `fenced`; the next drain finishes that if it was interrupted. A drain holds the same fence from reading a
  file until deleting it, so each batch gets one final ack. `onAck` always runs after the fence is released.
- **Write outage.** Taking a ticket and staging only read SQLite, so a batch is still staged when the
  database refuses writes. A stale batch is answered `fenced` even if that cannot be recorded. If the ledger,
  epoch or Privacy Zones cannot be read, nothing is staged and `ingest` throws.
- **Buffered frames.** A telemetry minute with buffered frames is sealed before the merge, along with the
  following minutes up to the Board's next keyframe. Delta frames after the minute build on its last
  values, and a merged sample between them would corrupt every value up to the keyframe.
- **Merge.** Telemetry samples are deduplicated by `capturedAtMs` and fixes by `fixAtMs`; the stored one
  wins. An incoming fix within 5 s (inclusive) of a phone fix in the same minute is dropped. Stored
  fixes identical to an incoming one count as ingested earlier, not as phone fixes, so a repeated
  transfer merges to the same minute. This needs whole minutes: a sender puts every fix it holds for
  a minute in one batch and repeats them all if the minute grows, or its earlier fixes count as phone
  fixes and drop later ones within 5 s. Markers are deduplicated by time, type, Board, message and gap.
- **Faults.** Occurrences are merged by ID in the same transaction, never through the live fault path. The latest
  `last_observed_at` and the earliest `cleared_at` win, so an older batch cannot reopen a fault, and a
  Rider's dismissal is kept. A capture is stored once per occurrence, with one sample per
  `capturedAtMs`. After the samples are merged, each fault of the Board that is still open closes at the first
  stored Telemetry Sample after its last observation and not in the future. With no such sample it stays open
  until a later batch or a live session closes it. The fault a linked Board Session is observing is never closed
  this way; a reconnecting session does not hold its fault open. A fault handed over by a
  [Watch Takeover](watch-mirror.md#watch-takeover) is stored under the watch's ID before the phone connects, so the live
  session continues it and the batch that arrives later merges into the same row.
- **Board Warnings.** A batch carries findings only, and only `cell-spread` is accepted. The earliest first detection and
  the latest last detection win, and severity and payload come from the newer finding. Future detection times
  are stored as the phone's current time, so a clear made later still blocks them. A batch never
  clears a warning. A finding last detected at or before the warning's stored clear time is skipped (see
  [Board Warnings § Clear semantics](board-warnings.md#clear-semantics-all-kinds)).
- **Board stats.** `lastBattery` and `lastOdometer` are written only when newer than the stored value, for live
  readings too. A time in the future is stored as the phone's current time.
- **Unknown or deleted Board.** Its faults and captures are kept. Its warnings and stats are skipped.
- **After the commit.** A batch that changed only faults, warnings or stats counts as changed like any other. The
  phone rereads the Board's faults and warnings, so a live session continues from the merged state.
  An ongoing live fault stays the session's current one even when the batch stored a newer open fault.
- **Sync.** Changed minutes and new markers upload like recorded ones. An unchanged minute is not
  rewritten, so a retry uploads nothing. A minute ingested before its server version was pulled keeps both
  parts. An unknown Board gets a placeholder that is not uploaded.

### Bucket route previews

Favorite cards use the same simplified geometry as ride cards. Fully selected minutes read their
stored previews; partially selected edge minutes simplify original fixes inside the exact Favorite
range. Full minutes without a generated preview retain coarse anchors until the Ride summaries Maintenance
Job regenerates them. Reads are scoped to the
Favorite's board and preserve GPS/recording gaps. An empty native route stays empty in JS.

Schema 49 adds nullable `telemetry_minute_buckets.route_preview`. Each value is a JSON array of
segments `[firstFixMs, lastFixMs, encodedPolyline]`. Coordinates use signed delta-varint polyline
encoding at **E7** precision, not the common E5 precision. Each segment is simplified with
Ramer–Douglas–Peucker at 5 m tolerance in a local geographic projection, keeping its first and last
qualifying fix. A gap greater than 30 seconds between qualifying fixes starts another segment.
`NULL` means the preview has not been generated; `[]` means it has no qualifying GPS fixes.

On each recording flush, native inserts the raw fixes and replaces the affected minutes' previews
inside the same transaction. It reads only that minute's original fixes, scoped to its Board and
Ride Recording, through the indexed time range. It never simplifies an already simplified preview.
This also handles late fixes and a restarted process without a second persistent cache. A failed
preview write rolls back the entire recording batch. Telemetry-only flushes preserve the geometry.
The full Ride Track remains unchanged.

Both platforms flush at 25 buffered telemetry samples or GPS fixes. Android schedules a flush after
5 seconds; iOS now has the same 5-second deadline for sparse batches, cancelled by threshold or
explicit flushes. A minute bucket is updated repeatedly, rather than waiting for the minute to end.

History reads decode and join the saved segments, using their endpoint times to preserve gaps across
minute boundaries. `RideRoutePoint.breakBefore` starts a new thumbnail subpath. Thumbnail fitting
uses Web Mercator and one uniform scale for both axes, centred in its frame, never tighter than
300 m across. It does not smooth corners.

Thumbnails draw a dark street map behind the route. Native `MapTiles` downloads 512 px JPEG tiles of
a Mapbox-hosted style from the Static Tiles API and keeps them in the app's cache directory with no
expiry, authenticated with the Mapbox token from Service Config; concurrent requests share one download and a failed one stores nothing. The style is the
One Dark ground layers without labels, icons or boundaries, published to the app's Mapbox account
with `bun run map:publish-thumbnail-style` (needs `MAPBOX_SECRET_TOKEN` with `styles:list`,
`styles:read` and `styles:write`). Its `owner/styleId` is a native constant and part of the cache
path. Republishing under the same ID leaves cached tiles as they were. A thumbnail shows its map only
once every tile it needs is on disk; until then, and offline, it shows the plain route. The map
ignores Privacy Zones, so it is for on-device display only. The 30-second gap rule shares the existing limitation around short
Privacy Zone spans: no explicit privacy-break metadata is stored.

Older buckets keep their first-coordinate fallback until the Ride summaries Maintenance Job runs. It
regenerates previews from retained Ride Track fixes, alongside the other summaries. Schema migration
and ordinary reads never scan historical tracks or mutate them. Backups preserve the preview column
across platforms.

## Favorite Media

Media attaches only to a **Favorite** via an explicit OS picker, copied into Favorite-owned app storage and tracked by the native `favorite_media` manifest ([ADR-0030](./adr/0030-favorite-media-is-curated-copied-storage.md)). Broad photo-library scanning is retired.

### Qualification And Placement

1. Use the asset's creation timestamp as capture time (playback start time for videos). Exclude assets without a valid creation timestamp; do not substitute file modification time.
2. Ignore all asset EXIF GPS metadata so media never reveals locations omitted by Privacy Zones.
3. Find the nearest recording-backed GPS fix in `sessionGpsSamples`.
4. Place the asset on the map only when that recording-backed GPS fix is at most `30_000ms` from capture time and belongs to the same continuous recording-backed GPS span.

A continuous recording-backed GPS span contains adjacent GPS fixes no more than `30_000ms` apart that belong to the same Board. A `recording_stop` marker between them splits the span; BLE disconnects and telemetry gap/error markers do not. Span coverage begins at its first GPS fix and ends at its last GPS fix; matching tolerance does not extend it. Video telemetry overlays still respect telemetry gaps and disconnect markers.

No valid nearby recording-backed GPS fix means no map pin. Media cannot match into or across a gap detected by the span rules above, even when a fix on its other side is within `30_000ms`. Privacy Zone filtering stores no explicit break: a short filtered span below the time-gap threshold may still be treated as continuous. See [ADR-0009](./adr/0009-privacy-zones-drop-ride-recording-samples.md).

## Ride grouping

Ride boundaries are derived from recorded data only.
`RideHistoryRepository` groups minute buckets oldest-first inside one database snapshot. The same
native grouping implementation feeds both Ride History pages and Profile Stats, for old and new rides
alike.

A ride is one Board's Telemetry Samples. A new ride starts when:

- the Board id changes
- the gap between the last Telemetry Sample bucket of the ride and the next one exceeds the rider's
  `rideSplitGapMinutes` setting ("Split rides after" in History settings, default 30)
- a `recording_stop` marker of that Board lies between them (explicit Stop Recording)

Idle Pause halts frame writes while the board is disengaged, so a long stop while connected splits
on the frame gap. Disconnect, app kill, auto close, BLE loss and process restart do not split.
`disconnected`, `app_stop`, `connection_lost` and `error` markers stay visible as Ride History
Markers and as `boundaryBefore`, but never split.

GPS-only buckets (Ride Track fixes, no Telemetry Sample) never start a ride and never move the
split baseline. They attach to the preceding ride of their Board when inside the split window and
before any Stop Recording, in practice the Ride Dropout Grace tail after the last frame, and
otherwise belong to no ride. Inside a ride they still widen the Moving Window and the route.

A ride continued by a [Watch Takeover](watch-mirror.md#watch-takeover) stays one ride: the watch leaves no
`recording_stop`, and its part joins the phone's once the last batch is ingested.

Boundaries have minute-bucket resolution: a Stop Recording and restart inside the same minute
cannot split. Boards without Refloat state record frames while standing, so a long stop while
connected stays one ride for them.

## Map Rendering

History route comes from `sessionGpsSamples`, which is the Ride Track: the route can extend past the last telemetry sample.

- Route line: all selected GPS samples as one `LineString`.
- Start pin: first GPS sample, green.
- End pin: last GPS sample, error color.
- Seek pin: the track fix nearest the scrub head, yellow GPS marker color. It keeps moving through telemetry-less stretches, where the graphs show a gap.
- Marker pins: each `sessionMarker` is mapped to nearest GPS sample by timestamp.

## Ride export

GPX, CSV, and Floaty JSON exports are implemented on Android and iOS, plus multi-ride `.zip` bulk export.

- Export reads a history entry's full stored range (scoped to its Board) or a Favorite's exact saved range: independently of chart zoom, playback position, or the chart reader's 20,000-sample cap.
- Native streams the temporary file in batches inside one database snapshot; JS opens the system share sheet. Both menu items stay enabled without preflight queries (empty input produces a valid empty export).
- CSV is for debugging: includes all retained telemetry (including spikes and sanitizer-excluded samples) without smoothing or interpolation, while applying the standard 20 m GPS precision rule. External-app importer compatibility is rider-led and not verified as a guarantee.

### Bulk export and delete

**Select all (N)** sends `{filter, excludeIds}` so native resolves matching rides not yet paged in (`N` from `countRideHistory`); explicitly picked rides/Favorites pass `{rides}` windows.

- **Export:** one format (GPX, CSV, or Floaty) per run; native streams a flat `.zip` (no ride cap, stops mid-file on Cancel) named `vescape-rides-<day>.zip` or `vescape-rides-<first>_<last>.zip` with entries `YYYY-MM-DD_HHMM_<board>.<ext>` in device time (`-2`, `-3` on clashes).
- **Delete:** `deleteRides` runs in one transaction and preserves Favorite ranges inside deleted rides; deleting Favorites keeps their underlying rides. Ride deletes, range deletes and Clear History record one `telemetryRange` Sync Action per Board for each post-subtraction range in the same transaction (`board`, `unowned` or `all` scope, `deletedAt` at least the newest affected minute bucket's `updated_at`). Rider-facing entity deletes record their typed Sync Action the same way; local-only app settings (`maintenanceJob.*`, `syncWifiOnly`, `syncRidesEnabled`, `syncPlacesEnabled`, `syncRidesBannerDismissed`) record none.

### CSV mapping and merge

Floaty's reference CSV uses Unix timestamps in milliseconds, board speed in km/h, duty cycle as a
fraction, currents in amperes, temperatures in Celsius, distances in metres, and angles in degrees.
Map matching stored fields into those representations, independently of display-unit preferences.

| Floaty field             | Vescape source                              |
| ------------------------ | ------------------------------------------- |
| `timestamp`              | Stored telemetry capture time               |
| `speed`                  | Board speed                                 |
| `batteryVolts`           | Battery voltage                             |
| `motorTemp`              | Motor temperature                           |
| `controllerTemp`         | MOSFET temperature                          |
| `lifeDistance`           | Odometer                                    |
| `rollAngle`              | Roll                                        |
| `pitchAngle`             | Balance pitch                               |
| `truePitchAngle`         | Pitch                                       |
| `state`                  | Lower state bits of the stored packed state |
| `setpointAdjustmentType` | Upper state bits of the stored packed state |

Other matching fields include `dutyCycle`, `batteryCurrent`, `motorCurrent`, `switchState`, `adc1`,
and `adc2`; preserve their meaning when mapping the stored representation. Unsupported columns
are omitted, not populated with fabricated values. Specifically omit `inputTilt`, `throttle`,
`ampHours`, `wattHours`, `remainingDistance`, `batteryUtilization`, `phaseUtilization`, and
`faultCode`. Board-owned fault occurrences are not a per-sample fault column.

Also omit `tripDistance`: do not invent a trip counter by subtracting the initial odometer.
Omit `batteryPercent`: Vescape derives it when reading history using the Board's current battery
configuration; it is not stored telemetry.

Produce one CSV row per telemetry sample. Match Floaty's GPS merge over chronological data:

- Attach the latest accepted GPS fix at or before the telemetry timestamp.
- Before the first accepted fix, use that first fix; after the final fix, keep the final fix.
- Retain the telemetry timestamp and expose the GPS fix's own `gpsTimestamp` and `gpsSpeed`,
  alongside its coordinates, altitude, and accuracy.
- With no accepted GPS fixes, preserve telemetry rows with empty GPS fields.

This merge repeats GPS observations; it does not interpolate coordinates or create new GPS fixes.

### GPX implementation

`exportRideGpx` takes `RideExportOptions` (exact Board/time scope, including unassigned Boards) and
returns a closed `RideExportFile` written to a UUID path in native temp/cache storage (partial files
deleted on failure; JS waits for the menu's native dismissal before invoking iOS system sharing).

Native reads raw Ride Track fixes in `(fix_at_ms, id)` keyset pages of 1,000 inside one database
snapshot, advancing the cursor past the last raw fix even when a full page fails precision filtering.
Output is UTF-8 GPX 1.1 with escaped names, degree coordinates, optional metre altitude, UTC ms
timestamps, and optional m/s speed under Garmin TrackPointExtension v2; GPS-only spans need no
telemetry and empty input writes a valid empty track.

### CSV implementation

`exportRideCsv` shares GPX's intent, temporary-file lifecycle, snapshot, and system-share flow.
UTF-8 CSV uses explicit headers and CRLF rows; cells containing commas, quotes, or newlines are
quoted, with embedded quotes doubled. Missing readings stay empty. An empty telemetry range
produces the header alone, even when the range contains GPS fixes.

The stable column order is:

```text
timestamp,speed,dutyCycle,batteryVolts,batteryCurrent,motorCurrent,motorTemp,controllerTemp,lifeDistance,rollAngle,pitchAngle,truePitchAngle,state,switchState,setpointAdjustmentType,adc1,adc2,altitude,latitude,longitude,accuracy,gpsSpeed,gpsTimestamp,erpm,balanceCurrent,rawSwitchState
```

The matching Floaty columns retain their relative order. `adc1` and `adc2` are volts. GPS altitude
and accuracy are metres, coordinates are degrees, `gpsSpeed` is metres per second, and both
timestamps are Unix milliseconds. `erpm` is stored electrical RPM; `balanceCurrent` is amperes.
These values do not follow display-unit preferences.

`state` is the packed state's low nibble; `setpointAdjustmentType` is its high nibble.
`switchState` uses Floaty's enum: 0 off, 1 ADC1, 2 ADC2, 3 both. The stored switch byte's low
nibble is 0 off, 1 half, 2 full. Half chooses ADC1 when its stored voltage exceeds ADC2, otherwise
ADC2, matching the reference decoder. Unknown low nibbles, or a half state without both ADC
readings, yield an empty cell. Upper flag bits never become a footpad state. Appended
`rawSwitchState` preserves the complete stored byte, including handtest and beep flags.

Telemetry reads use `(captured_at_ms, id)` keyset pages of 1,000, replaying the predecessor
keyframe before emitting the selected range. Reconstruction carries values across pages,
honors explicit NULL changes, and resets on keyframes or recording changes. iOS applies the
same decoder to imported Android delta rows. No statistics, exclusions, battery configuration,
chart smoothing, or chart sample limit participates. Each retained row appears once, even
when incomplete retained data leaves empty cells.

GPS uses the same raw paged reader and precision rule as GPX. The merge retains two accepted
fixes and one page, attaches the latest fix at or before each telemetry row, uses the first fix
before it, and keeps the final fix afterward. Equal-time fixes resolve by row id. No accepted GPS
leaves GPS cells empty; GPS-only stretches add no rows. Both streams stay bounded in native
memory and only the finished file URI crosses the bridge.

Shared Room/GRDB fixtures cover 23,005 telemetry samples, equal-time rows, negative spikes,
mid-chain range starts beyond one page, optional NULL transitions, keyframe resets, state and
switch decoding, rejected GPS pages, legacy precision, first/previous/final GPS matching,
missing GPS, exact Board scope, empty telemetry, and escaping. External imports and device
share sheets remain rider-led tests.

### Floaty JSON implementation

`exportRideFloaty` writes a Floaty 3 session JSON (`schemaVersion: 2`), the only per-ride format
Floaty imports (Sessions → ⋮ → Import session). It shares the CSV's intent, snapshot, frame
decoder, and GPS reader, and returns `application/json` / `public.json`. Unlike the CSV, Floaty
requires a number in every log and location field, so this format fills the columns that the CSV
leaves out:

- `logs`: one per stored frame. A repeated millisecond keeps only its first frame, because Floaty
  keys logs by `(sessionId, timestamp)`. Missing readings and unsupported columns are 0. `speed`
  is km/h and, like `dutyCycle`, unsigned, so reverse riding agrees with GPS speed.
  `dutyCycle` and `batteryPercent` are 0–1 fractions, and `lifeDistance` and `tripDistance` are
  km. `tripDistance` sums forward odometer steps, so an odometer reset rebases instead of going
  negative.
  `batteryPercent` is the Board's current battery configuration applied to each frame's voltage
  and current, without smoothing. `ampHours` and `wattHours` are consumed counters, like VESC's:
  they accumulate discharge current and power between consecutive frames, and regen never
  subtracts. They are not accumulated across gaps over 5 s.
- `locations`: one per precise fix, with unique timestamps. `speed` is km/h, and altitude and
  accuracy are metres.
- Session: `id` is a UUID v3 of Board and range, so importing the same ride again does not
  duplicate it. `distance` is the final `tripDistance`. `polyline` (Google encoding, 1e-5°) and
  the bounding box come from the locations; they are null when there are none.

Logs, then locations, then the session totals are streamed in one pass. Numbers are exact decimals
of the stored integers, which keeps the output identical across platforms. The Room and GRDB
contracts compare a fixture export byte for byte against
`modules/vescape-core/shared/ride-export-floaty-expected.json`.

### Live telemetry CSV

The telemetry panel's **Export CSV** writes the live telemetry window instead of stored history:
every frame native holds in memory for the configured live telemetry length, at the full packet
rate, oldest first. `exportLiveTelemetryCsv` takes no options and returns the same closed
`RideExportFile`. The file uses the ride CSV's columns and decoders; live frames carry no GPS fix,
so the location columns stay empty. An empty window rejects instead of producing a header-only file.
