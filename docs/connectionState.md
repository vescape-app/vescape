# Connection state

→ [index](./index.md)

## Rule

Native owns live truth. JS sends intents and renders native snapshots.

JS must not optimistically set board connection status. If UI shows `connecting`,
`connected`, `stale`, or `error`, that value came from native `LiveState`.

## Legacy firmware identity

Removal boundaries and code markers are tracked in [legacy Float support removal](./legacy-float.md).

Link Integrity compares INFO responses using the precision captured by the saved Board Link.
INFO v1 supplied only major/minor and no package name. Older app versions saved that response as
`Refloat 1.2`, even when the package was Float; current versions display `Float/Refloat 1.2`.
Both saved forms accept Float or Refloat observations with the same major/minor, including richer
INFO v2 versions such as `Refloat 1.2.7`. This avoids invalidating an unchanged Board after an app
upgrade. A legacy link cannot detect a package or patch change that INFO v1 never recorded.

Saved INFO v2 identities retain exact package, patch, and suffix checks. Compatibility does not
allow an observation to drop those known facts. VESC firmware, BMS, and Board Link Version checks
still apply. The comparison also accepts the corresponding derived base-version precision change;
it does not rewrite persisted versions or change Tune Compatibility keys.

## Snapshot vs event contract

Native emits `onLiveState` and exposes `getLiveState()` (canonical `LiveStateEvent` type lives in
`modules/vescape-core/src/index.ts`). Both platforms use the same history contract: `getLiveState()`
includes the retained `recentTelemetry` and `recentLocations` windows; `onLiveState` status events
carry empty history arrays, including storage-failure events. The empty arrays in an event mean
history was omitted, not cleared. JS merges the latest GPS fixes from events and replaces its
history only from an explicit snapshot. Replay teardown still clears replay fixes.

`reach` names the [Boards in reach](#boards-in-reach) in both, so a JS reload shows them without a new
advertisement. It is separate from `scan`, which describes only the Add Board scan.

## Runtime split

Native has separate live runtimes:

- board runtime: BLE GATT, VESC polling, telemetry, reconnect, board recording
- GPS runtime: location listener, latest fix, recent fixes, map data
- scan runtime: BLE scanner owned by the Expo module bridge

Board connect/disconnect must not clear GPS fixes. GPS _state_ is app-level map data.
On iOS, `GpsMonitor` owns the location manager and `LocationTracker` owns fix state, course
derivation and the recent-fix window. `BoardSessionController` reads the tracker and wires its
consumers. Replay teardown alone clears recorded fixes.

App-level state is not the same as an always-on radio. Whether the monitor runs, and how hard, is
resolved from demand. See below.

### GPS demand

`GpsDemand.resolve` is the one place that decides the **GPS Power Mode**, on both platforms, from
five facts:

| input                | source                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------- |
| app visible          | native activity/app lifecycle, pushed into `BoardConnects` and the controller                                 |
| riding               | a Board Session exists, Idle Pause is not holding it, and the link is up or inside the **Ride Dropout Grace** |
| manual Public Ride   | the rider explicitly started sharing location without a Board Session                                         |
| watch navigating     | a Watch Mirror is taking frames while Navigation has a drawable route (`WatchMirrorCoordinator.navigating`)   |
| replay owns position | a replay is feeding recorded fixes through the live path                                                      |

Resolution, in order: a replay forces `off`; riding, a manual Public Ride or watch navigating
gives `ride`; a visible app gives `map`; otherwise `off`.

The modes differ only in what they cost:

- `ride`: background delivery, best accuracy, no distance filter, OS auto-pause disabled. Nothing
  may cut a Ride Track short.
- `map`: **foreground-only** delivery, best accuracy, a small distance filter, OS auto-pause
  enabled. The rider is looking at the screen, which already dominates the power draw; the saving is
  that this mode cannot outlive the app going to the background.
- `off`: the location manager is torn down, not idled.

Every input calls `refreshGpsDemand()` when it changes, so no call site has to know the whole rule.
Two of them are easy to get wrong:

- **Time** produces no event, so the dropout grace arms a one-shot timer. It belongs to the _first_
  link loss: the reconnect entry point is re-entered on every failed attempt, and re-arming there
  would let an endless retry loop push the cutoff out forever.
- **Ride Together participation** mostly ends in ways the rider never asked for (the host ends the ride,
  App Status blocks the socket, the relay reports the ride gone). The observer reports its own
  participation edge rather than the caller refreshing after calling `join`/`leave`, which also fixes
  Android ordering: its observer mutates behind a `handler.post`.

Consequences worth naming:

- The wrist draws its route around the rider's live position, so Navigation on a Watch Mirror keeps
  fixes flowing from a pocket without a Board or Ride Together. The input follows the wrist's own
  push gate: an asleep or unreachable Watch Mirror, or a route that is computing, failed or cleared,
  stops paying for fixes. The coordinator re-evaluates it on every watch tick and refreshes demand
  on an edge.
- Backgrounding the app with no ride, no Ride Together and no wrist Navigation stops GPS entirely. On
  Android that also drops the `LOCATION` foreground-service type, which lets an otherwise idle host stop existing.
- Idle Pause stands GPS down while the app is backgrounded. Recording is already halted there,
  so nothing is lost but the time-to-first-fix on resume.
- The `gps_fix_stale` watchdog runs only in `ride` mode. In `map` mode a stationary rider produces no
  fixes by design, so watching for silence would log noise rather than a fault.

### GPS phase

Native decides the phase; JS renders it and never derives one from a boolean.

- `idle`: no location manager is held. The normal resting state whenever demand is `off`, not a
  fault.
- `starting`: a manager is held but updates are not running: the iOS permission dialog is open, or
  the Android foreground service that arms the monitor is still starting.
- `active`: location updates were actually requested and fixes can arrive.
- `error`: the monitor refused or failed. Always carries the same string as `gps.error`.

`gps.mode` sits alongside it and carries the **GPS Power Mode**. Phase says whether fixes flow; mode
says what they cost, and therefore why they flow at all.

## JS role

`src/bootstrap/liveStateSync.ts` owns the combined native status and location subscriptions at
app root, independently of the active screen. Startup, foreground entry, and retention-setting
changes restore both mirrors from one `getLiveState()` snapshot.

- `bleStore` and `liveTelemetryRuntime` mirror board, scan, recording, and board telemetry state.
  Board connection changes reset only board presentation; scalar ticks remain on SharedValues.
- `src/modules/location/store/locationStore.ts` owns the JS GPS status, latest fix, and precise
  trail. `onLocation` publishes on a separate one-second cadence. Approximate fixes update the
  position marker without entering the precise trail.
- Full snapshots replace each domain's retained history, including an empty native window.
  Status events merge latest GPS fixes and never interpret omitted history as a clear command.
- Starting or ending a debug replay sends a full snapshot with the trail cleared, so replay
  coordinates cannot join the real trail.
- Board connect/disconnect and GPS permission refresh do not own the location subscription.
  Background collection and GPS power decisions stay native on both platforms. JS calls
  `refreshLocationDemand()` once a location permission prompt is answered: a nudge, not a start
  command, because permission grant is the one demand input native cannot observe for itself.

Board Warning and VESC Fault pushes replace the Board's whole slice. If a push arrives during a
pull, discard the older pull result. Native re-emits Maintenance Job state and Ride Notices when the
frontend becomes active. See [ADR 0062](./adr/0062-native-js-mirrors-are-gated-pushes-healed-by-foreground-pulls.md)
for the background delivery rule.

## Navigation

Navigation follows the Direction Point, including while routing fails. Changing the Direction Point
clears the old path immediately. Recomputing to the same point keeps a usable path if the request fails.
Native claims intent tokens before dispatching work so the last tap wins across asynchronous requests.
Path and Navigation Profile writes share a queue and re-read current state before persisting.
The saved `polyline6` route stays outside the JS settings snapshot to keep unrelated settings reads small.

Route Progress projects onto the nearest segment even far from the route so the rider can reattach
after a detour. This can snap between nearby legs on a figure eight or out-and-back. Automatic
reroute uses deviation from the route and backs off after failures.

## Android Board notification

The foreground notification survives a disconnected Board Session as an idle Connect action until
Exit or auto close. While a session still exists, including during reconnect, the rider can cancel
it with Disconnect. Live telemetry appears only while Connected.

## Board connect decisions

`BoardConnectArbiter` in the core decides every start and stop of a Board Session, on both platforms.
Each phone host has one `BoardConnects` around it, which loads the Board, runs the arbiter's effects
and answers whoever asked. Nothing else may begin or end a session. The scenarios in
`shared/board-connect-arbiter-contract.json` run against both implementations.

| state       | meaning                                                                                |
| ----------- | -------------------------------------------------------------------------------------- |
| `Idle`      | nothing is connecting or connected                                                     |
| `Waiting`   | auto-connect is allowed, but its Board has not been seen nearby yet                    |
| `Resolving` | a start was accepted and its Board is loading; a session it will replace keeps running |
| `Session`   | a Board Session exists, including while it reconnects                                  |
| `Linking`   | `BoardLinkFlow` owns the radio for a Board Probe, and only it ends this state          |

Which starts are accepted in each state:

| origin         | `Idle` | `Waiting` | `Resolving`                | `Session`                       | `Linking` |
| -------------- | ------ | --------- | -------------------------- | ------------------------------- | --------- |
| `launch`       | yes    | no        | no                         | no                              | no        |
| `autoStart`    | yes    | yes       | only over `launch`         | over a `launch` never connected | no        |
| `notification` | yes    | yes       | over `launch`, `autoStart` | no                              | no        |
| `restore`      | yes    | no        | no                         | no                              | no        |
| `rider`        | yes    | yes       | yes                        | yes                             | no        |
| `linkFinished` | yes    | yes       | yes                        | yes                             | no        |
| `replay`       | yes    | yes       | yes                        | yes                             | no        |

- **Automatic starts** are `launch` and `autoStart`. They also need their setting on, no stored manual
  disconnect for the Board and no open "Don't restart for" window. These are checked when the start
  is requested, if known, and again when loading finishes.
- **Loading changes nothing.** The old session, the selected Board and the stored manual disconnect stay
  as they are until the load is accepted. A failed load leaves a replaced session running. Auto start
  selects its Board only once accepted. The one exception is the rider choosing a Board: that choice is
  stored while the Board loads, so a Board without a Board Link stays selected although its connect fails.
  Choices are stored in the order they were made, so after quick taps the last one stays selected.
- **Every start has a token.** A result or session end with an outdated token is ignored, and every
  request is answered: begun, or rejected with an error. JS `selectBoard` resolves when the session begins, not
  when the Board is connected. A connect failure after that arrives as `onError` and in the live state, while
  the session keeps retrying if it can.
- **Any stop** cancels loading and ends the session. Only the rider's stop (app, notification or Live
  Activity) stores a manual disconnect, also while the Board is still loading. Exit, linking, replay
  teardown and database restore store nothing.
- **A manual disconnect is cleared** only by the rider: connecting from the app or the notification,
  finishing Add Board, or selecting a Board.
- **A Board held by the watch** (see [below](#board-held-by-the-watch)) refuses `launch`, `autoStart` and
  `restore`, when requested and again when loading finishes. The other origins still win.
- **Linking** cancels loading and ends the session. During it, a stop ends only the link session.
- **`launch` waits first.** An accepted `launch` loads its Board and moves to `Waiting`. Seeing that Board
  loads it again, with every check repeated, and only then begins a session. If the host cannot see scan
  results, `launch` begins its session directly.
- **Leaving `Waiting` without a connect** happens when the app is hidden, the rider stops or selects another
  Board, `autoConnect` is turned off, the Board is deleted or linked again, or the Add Board or
  Board Link screen opens. The same events cancel a `launch` that is loading. A sighting carries the token
  of the wait it belongs to, so a late one is ignored.
- **`launch` is tried again** after another start ends without a session, after linking, and after a Board is
  selected, deleted or linked again. A stop or a session end does not start it again by itself, but
  returning to the app does while the state is `Idle`: `appResumed` runs on every activity resume (Android)
  or `didBecomeActive` (iOS). That is also how a permission granted in a dialog or in Settings takes effect.
- **Board setup holds `launch` back.** JS reports the Add Board and Board Link screens with
  `setBoardSetupOpen`, from opening to closing, so the old Board is not connected between linking and saving
  the new one. Closing them tries `launch` for the Board selected then.
- **Turning off the setting** behind an automatic start cancels that start while it loads.
- **Auto start takes over from launch** because it knows which Board is nearby. It replaces a launch that
  waits or loads. A launch session exists before its Board was seen only when the host cannot see scan
  results; Auto start replaces it only while it has never connected, and only for another Board. Both are
  checked when loading finishes. Otherwise the launch session stays.
- **iOS restoration** is a `Resolving` start that waits for CoreBluetooth. When it expires, fails or is
  cancelled, its timer and resume marker are cleared, so later connects are free. The connections
  CoreBluetooth restored are cancelled too, or they would take the Board from the watch. This waits for
  Bluetooth, and for a Rider start that is still loading, because the peripheral that start connects is kept.

On Android an accepted start may have to wait for `CoreForegroundService`: `BoardConnects` keeps it pending
until the service is in the foreground, and the service stays alive while a start is loading or pending.

## Auto-connect

Auto-connect runs while the app is **visible**, on both platforms, and connects the selected Board once it is
**seen nearby**. Each time the app is opened, `BoardConnects.launch` starts waiting; hiding the app stops it.
A process without UI (Auto start, an Accessory relaunch, a wrist command) neither waits nor auto-connects.

- Android: `AppVisibility`, registered by `AutoConnectProvider`, counts started activities.
- iOS: `AppVisibility` in `VescapeLaunchSubscriber` observes the application notifications. It is
  registered right after `prepareForLaunch()`, so CoreBluetooth state restoration (ADR 0034) asks first
  and the launch start is refused while a session is being resumed. If the restore expires while the app
  is visible, waiting starts then.

While waiting, the Board phase stays `idle`: there is no Board Session, foreground service, notification
or Live Activity for the Board. Tapping Connect starts the persistent connect as usual. A Board that is
turned on after the app was hidden is connected only by Android Auto start, or when the app is opened again.

The nearby Board scan below tells auto-connect that its Board appeared.

**Android cannot see scan results** without the scan or precise Location permission or with Location off, so
auto-connect then connects directly. It does the same after three failed scans in a row. A Virtual Board
does not need the radio, so auto-connect keeps waiting for it.

Auto-connect no-ops when the `autoConnect` setting is off, no Board is selected, the Board has no
Board Link, or the rider's manual disconnect of that Board is still stored.

JS never triggers auto-connect. Its only part is writing the `autoConnect` setting and
prompting for BLE permissions; native reads the persisted setting and connects
on its own, with or without a JS runtime.

### Nearby Board scan

`BoardPresenceScanner` looks for all linked Boards while the app is visible and no Board Session exists, also
with `autoConnect` off or after a manual disconnect. It stops when the app is hidden, a session starts or the
Add Board or Board Link screen opens. A Board that is still loading does not stop it.

There is one scan for auto-connect and for the connect button. It belongs to `BoardConnects`, so a JS reload
does not stop it, and it is separate from the Add Board scan and its scan phase. It matches ids in the scan
callback, and Virtual Boards through `VirtualBoards.scan`. Bluetooth off pauses it and Bluetooth on resumes
it. It never shows a permission prompt. The list of linked Boards is read again when a Board is selected,
saved or deleted, after a sync pull and after a database restore.

- **Android** limits scan starts for the whole app (5 per 30 s) and downgrades a scan after 10 minutes.
  `ScanBudget` leaves starts free for the Add Board, Accessory and External Battery scans, and this scan gives
  way while one of them runs. A changed list of Boards, or auto-connect starting or stopping to wait, keeps the
  running scan. It renews itself after 8 minutes, later if no start is free, and the old scan runs until then.
- **iOS** scans on its own `CBCentralManager` without a restore identifier, created only once Bluetooth is
  allowed. It asks for duplicate advertisements, because one report per Board cannot show that it left.

### Boards in reach

`BoardReach` in the core turns sightings into the `reach` field: `boardIds`, the linked Boards in reach, and
`switchBoardId`, the one to offer while the selected Board is not in reach. The host only feeds it sightings
and the list of linked Boards. It publishes when either value changes, not for each advertisement.

- A Board is in reach from its first advertisement until 30 s after its last one. It leaves at once when
  Bluetooth goes off, when it is deleted or linked again, and when the scan stops.
- A Virtual Board announces itself once, so it stays until the Virtual Hub withdraws it.
- `switchBoardId` is chosen 1 s after the first other Board is seen, so that the strongest signal wins and not
  the first advertisement. The choice then stays while that Board is in reach, so two Boards never alternate.
- When Android cannot see scan results, no BLE Board is in reach.

While the phase is `idle`, the main connect button follows it (`getConnectChoice`):

| in reach                               | text                      | tap                             |
| -------------------------------------- | ------------------------- | ------------------------------- |
| the selected Board                     | `Connect to <Board Name>` | connects                        |
| another linked Board, not the selected | `Switch to <Board Name>`  | selects and connects that Board |
| none                                   | `Connect to the board`    | starts the persistent connect   |

The app never switches Boards by itself. While another Board is offered, auto-connect keeps waiting for the
selected one. The switch is one native `selectBoard` call; a separate disconnect would store a manual
disconnect for the Board the rider leaves.

### Board held by the watch

While a [Standalone Watch](watch-mirror.md#standalone-watch-wear-os) rides a Board, the phone keeps a hold on
that Board (`WatchHolds` in the core, one per watch). A hold starts and is renewed only by a live
`WatchSessionStatus` message. It lasts `WATCH_HOLD_TTL_MS` (90 s) from when the phone received that message,
on a clock that cannot be set and also counts sleep, and it ends at once when the watch reports the end of its ride.

- **A stored status never makes a hold.** The Data Layer replays its last item, which may be days old. If it
  says a ride runs and the phone holds nothing for it, the phone asks the watch, and only the answer counts. iOS
  can ask only a reachable watch, so it asks again each time the watch becomes reachable. A
  stored end is final for that session. Watch times are only compared with each other, to drop messages that
  arrive late.
- **Holds survive the phone app.** They are stored with their receive time and a boot id, and read back
  before the first automatic start (iOS: before restoration is accepted). A hold from another boot is dropped.
- **What it stops.** Automatic starts are refused, `Waiting` for that Board becomes `Idle`, and a session that has lost its
  link, or an automatic one that never connected, ends. This is not a manual disconnect. A connected session
  stays, and so does one the Rider started that is still trying for the first time.
- **When it ends**, `WatchHoldChanged` tries `launch` again if nothing else is running, and Android renews its
  companion presence request.
- **A takeover that starts** ends whatever runs without a connected Board: a session still trying or
  reconnecting, a waiting Board, or a start that is loading, for any Board. This is not a manual disconnect,
  and nothing starts in its place. A connected Board stays: a takeover of that Board does nothing, and a
  takeover of another one is refused with a Ride Notice, as is one during a Board Probe.

Live State carries it as `watchSession` (`boardId`, `state`, `recording`, `takingOver`), separate from
`reach`. Unless the phone is connected to a Board, the main button then shows `Take over <Board Name> from watch`
above every other choice, also while the phone was reconnecting or the Board is not in reach. The tap selects
that Board and starts the [Watch Takeover](watch-mirror.md#watch-takeover). With several watches, the one
holding the selected Board is shown, else the one heard last.

### Connection ownership

Native owns the connection throughout. On Android the foreground service keeps BLE work
alive while JS is backgrounded or frozen.
Every service start command calls `startForeground()` first and only then decides what to do,
stopping the service if nothing needs it. Android kills the app when a service started with
`startForegroundService()` stops before making that call, and that start is not tied to the command
that stops it: a sticky restart, notification Exit, or a launch whose GPS or auto-connect demand
is already gone can each arrive while another start's promotion is still pending.
Companion auto-start starts that service from the background, and Android withholds while-in-use
location from a background-started foreground service, so hands-off rides record GPS only with
"Allow all the time" location access.

### Android Auto start

Auto start launches the app when an associated Board appears nearby, and it has two independent
triggers that both end in `BoardConnects.autoStart`:

- CompanionDeviceManager presence: `BoardCompanionDeviceService.onDeviceAppeared`, from
  `startObservingDevicePresence` on each associated Board.
- An app-owned background scan, `CompanionPresenceScan`, which delivers through
  `CompanionPresenceScanReceiver`. It is a `PendingIntent` BLE scan with one MAC filter per
  associated Board, low-power mode and first-match callbacks. Some vendor ROMs never run the system
  presence scan (OnePlus 9 Pro on OxygenOS 14 keeps the association but scans for nothing, even
  after a reboot), and this scan covers them. It is armed only where the controller offloads
  filtering, so it never costs a CPU-side scan.

The scan is re-armed on every process start (`AutoConnectProvider`) and whenever the association
set or the Auto start setting changes. It is removed when Auto start is turned off. Turning
Bluetooth off, including airplane mode, drops the scan. While the process is alive, the scan is
armed again when Bluetooth comes back on. A reboot also drops it, and nothing re-arms it on boot. Until the app next starts, Auto start
relies on CompanionDeviceManager presence alone, so on a ROM that skips presence it resumes only
after the rider opens the app once. The background service start is allowed
because of the companion association.

Without a hold, Auto start starts the service in the same call. While the watch
[holds a Board](#board-held-by-the-watch), `BoardConnects` first looks up which Board appeared, and a held one
is refused without starting the service. The scan receiver stays active for that lookup, and after 3 s the
service starts anyway. Holds are restored at process start, before either trigger can run. The end of a hold
arms the scan and presence again, but only while the process is alive: if it died during the hold, that waits
for the next process start.

A process that Auto start wakes has no UI, so auto-connect does not run in it and only the Board that
appeared is connected. When the app is visible, Auto start and the auto-connect scan can both notice the same
appearance. The arbiter gives it one session: Auto start takes over a launch that is waiting or loading, and
is refused once a session exists, unless that is a direct launch session still trying another Board. A second
Auto start trigger for the same appearance is refused as well.

Exit honours the "Don't restart for" window through `CompanionRestartGate`. Opening the app clears the window
before auto-connect starts waiting. With the window at zero, the scan relaunches the app as soon as the Board
advertises again.

### Accessories

Enrolled Accessories come up on process launch and are independent of the Board:
they come up with no Board selected, with the `autoConnect` setting off, and after a manual Board
stop, because the rider enrolled the Accessory rather than the Board it happens to ride with.

- Android: `AutoConnectProvider` → `CoreForegroundService.autoConnectAccessories` →
  `AccessorySessionManager`. The service is started only when something is actually enrolled, and
  once started, live Accessory sessions keep it alive the way a Board Session or GPS does: a rider
  with a light and no Board still has a link that must stay up.
- iOS: `VescapeLaunchSubscriber` → `AccessorySessionController.prepareForLaunch`, after the Board's
  prepare. Its central carries **its own restore identifier**, so CoreBluetooth can relaunch the app
  for an Accessory link; like the Board's, it only works when the central is re-created inside
  `didFinishLaunchingWithOptions`.

An Accessory link never optimistically reports connected. Each reconnect reads the manifest again
and checks it against the enrolled identity before any saved setting is used; a different unit
answering on a remembered handle is refused rather than driven. A drop reports `connecting`, not an
error, Android's `autoConnect` GATT and CoreBluetooth's open-ended `connect` both keep trying, and
`AccessorySessionManager` / `AccessorySessionController` push every change as `onAccessoryState`.

### Fast Connect Stability

The fastest stable path is not to wait longer; it is to avoid competing native
writes during startup.

- `connected` means first valid telemetry arrived, not just GATT ready.
- The runtime connect path is dumb: it seeds direct/CAN mode from the stored Board
  Transport and starts telemetry polling directly, with no startup discovery probes.
  CAN id resolution happens once at setup via Board Probe, not on connect.
- GATT descriptor timeout fallbacks must be canceled after successful CCCD writes,
  otherwise a stale timeout can double-resolve the connection.
- Every GATT connection, including a reconnect, has a discovery/subscription deadline on both
  platforms: initially 2 seconds, increasing to 4 then 6 seconds after handshake timeouts. It stays
  capped at 6 seconds until valid telemetry arrives or a new Board Session starts. Scan cycles and
  radio connect failures do not reset that allowance. The notification acknowledgement fallback
  runs after 1 second. Neither deadline delays a successful callback.
- Handshake timeouts, missing telemetry, and runtime GATT failures reset the stalled connection
  and retry. iOS clears interrupted writes when reconnecting so a missing write completion cannot
  block the new connection. Explicit Disconnect cancels recovery, including work deferred until
  Bluetooth powers on; malformed identifiers and replay failures remain terminal.
- Failure-driven retries on iOS use Android's backoff: 500 ms, increasing by 500 ms to 5 seconds.
  After 12 unsuccessful attempts, background retries wait 30 seconds. This counter resets on
  valid telemetry or a new session, independently of iOS's supplemental scan cycle.
- When iOS cannot retrieve a saved peripheral, its required target scan stays active across
  supplemental reconnect scan windows until the target appears or the rider disconnects.
- Tune/config reads should not compete with initial telemetry startup. If a config
  read starts while the board is still settling, prefer gating/queuing over adding
  long connection delays.

## Recording

Recording means real Ride Recording capture. A connected Board arms it; what becomes a ride in
history is decided afterwards from the recorded data alone.

- A connected Board must have armed it. Standalone GPS never starts one: GPS without a Board is
  map/status only, and creates no ride history.
- It saves Board telemetry **and** a Ride Track of GPS fixes, on two separate clocks.
- **It outlives the Board Link.** An unexpected drop does not disarm capture, and telemetry resumes
  when the Board returns. GPS fixes keep landing for the **Ride Dropout Grace**; past it the phone
  stops producing fixes, so the Ride Track ends there even though capture and the reconnect loop
  both continue. A board that is simply off is how a ride ends.
- There is no hard timeout and no GPS-based Idle Pause.
- Capture is disarmed by **explicit rider Stop Recording**, **explicit Disconnect**, a fatal board
  error, or service stop. Only Stop Recording writes the `recording_stop` marker that splits a ride;
  everything else just stops writing, and the frame gap decides.

### Ride boundaries

There is no stored recording identity or end time. Ride History starts a new ride on a Board change,
when consecutive Telemetry Samples are more than `rideSplitGapMinutes` apart, or at a
`recording_stop` marker. A disconnect, app kill, auto close or process restart followed by riding
again inside the split window stays one ride on both platforms; an iOS state-restoration relaunch
simply re-arms capture when the previous process was recording.

Within a live Board Session the rider's stop intent is held in memory: auto-recording fires at the
**first** board-ready of a session only, so a reconnect's board-ready never restarts a recording the
rider stopped. Auto-recording is therefore a _connect_ rule: enabling the setting mid-session does
not start a recording, and a later reconnect's board-ready does not either. The next Board Session
picks it up.

A Board Link session (the finalize step of Add Board) never records, whatever the auto-recording
setting or a pending record request says. It runs under the Add Board wizard's draft Board id before
any Board row exists, and a telemetry or Ride Track write for an unknown Board id mints a tombstoned
Board row ([ADR 0028](adr/0028-telemetry-is-keyed-on-board-id.md)). That tombstone would then make
the save from the wizard keep the board deleted. Both platforms mark the session with
`linkAttemptId` on the session config (`SessionConfig` / `BoardConnectConfig`), and
`RecordingCoordinator` refuses to record while it is set. The `link` scenario of
`test:core-integration` guards this with auto-recording on and GPS fixes flowing.

### Idle Pause and disconnection

While **connected**, the Board controls Idle Pause: the first disengaged Refloat sample
pauses both telemetry and Ride Track writes. RUNNING, TILTBACK, and WHEELSLIP are engaged states;
the next sample in any of those states resumes both streams, even at zero speed. Polling remains
at about 1 Hz while paused, accepting about a second of resume latency to save battery.
While the IMU detail screen is visible, polling uses the configured telemetry rate so the attitude
dial follows board movement. Closing the screen or backgrounding the app restores paused polling.
Phone movement cannot override the Board, and paused samples are never backfilled.

On **unexpected disconnection the pause gate is released**, because it halts GPS too and off the link
there is no Board engagement signal to ever reopen it. Recording continues on GPS alone for the
**Ride Dropout Grace** (`RIDE_DROPOUT_GRACE_MS = 120_000` ms) while capture and reconnect stay open;
past that grace, `ride` GPS demand drops until the Board returns or the rider stops recording. On
reconnection the detector takes over again from the next board-ready.

### Changing Boards

An explicit Connect targeting the **same** Board (the rider tapping Connect to hurry a reconnect
loop along) keeps capture armed from that connect, not from the board-ready after it, so no GPS Fix
is dropped in between.

An explicit Connect targeting a different Board ends the previous Board Session. The Board change
alone starts a new ride in history. Writes already admitted are flushed under their original Board;
GPS Fixes always carry the Board being recorded. Old reconnect work is cancelled and late callbacks
for the old Board cannot contaminate the new one.

Stopping a recording releases only its own GPS demand. An independent live GPS consumer (Ride Together,
the map) keeps its own lifetime and stays armed.

Debug raw BLE recording is separate. Android Dev → Debug recordings can capture
raw chunks, connection states, and location for diagnosis, then list and export
the JSONL files. Debug replay playback is intentionally removed from the app.

### Continuing a ride from the watch

A Watch Takeover connects with a recording intent. `continue` arms recording from the connect, whatever the
auto-recording setting. `stopped` means the Rider stopped recording on the watch: nothing records, and the
setting does not start it at board-ready. `default` follows the normal rules. The watch writes no
`recording_stop`, so both parts read as one ride.

## Restore

On app foreground/resume, JS calls `syncNativeState()` and shows a restoring state
until the first native snapshot arrives. The restored state comes from native
service truth, not from cached JS status.

### iOS state-restoration relaunch

A CoreBluetooth state-restoration relaunch (ADR 0034) rebuilds the Board Session that was live when
the process died, and re-arms capture when the resume marker says recording was on. Whether that
makes one ride or two is decided by the recorded data: riding again inside the split
window stays one ride. The dead interval stays a real gap in both streams: nothing is fabricated for
time the process could not run.

@platform-diff Android has no peer. `CoreForegroundService` keeps the process alive, so there is no
restoration relaunch, and its launch auto-connect is an ordinary cold start that may be days later.
