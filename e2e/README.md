# E2E

Maestro flows exercise the installed app like a user: tap, type, assert visible UI.

Maestro is pinned in `.maestro-version`. CI installs that version, and repository runners reject
a missing or different version before invoking Maestro. Run `bun run maestro:setup` after changing
the pin or when the version check asks for it.

## Run everything on Android

Run:

```sh
bun run e2e
```

If Maestro is missing or has a different version, the terminal offers to install the pinned CLI.
Non-interactive shells must prepare it first with `bun run maestro:setup`.

The terminal menu defaults to **All tests**. Press Enter to run native smoke, phone flows,
UI components, watch telemetry, Public Ride, and Cloud Sync in that order, or choose one suite. The shared
device picker asks for the phone and, when needed, a Wear emulator before any build. It can boot
an existing AVD.
Suites run sequentially because they install different app modes on the same phone. A workspace
lock rejects a second `bun run e2e` while one is active.

Each suite builds the current app and prepares its state. Phone, UI, watch, and Public Ride suites own
isolated Metro servers. Phone E2E also starts Virtual Hub and a fixture server. The Public Ride suite
starts a local relay. Servers, child processes, and temporary ADB reverse listeners are cleaned up
after success, failure, or Ctrl-C. Existing development
Metro sessions and unrelated tunnels are preserved. Flows reset the selected app's data.
The summary reports passed, failed, and not-run suites; a failure stops subsequent installs.

Use flags to skip the menus, including in non-interactive shells:

```sh
bun run e2e --all --device Medium_Phone --watch WearLarge
bun run e2e --suite phone --device Medium_Phone
bun run e2e --suite public-ride --device Medium_Phone --watch WearLarge
bun run e2e --suite sync --device Medium_Phone
bun run e2e --suite smoke --flow 02-alerts-speed --device Medium_Phone
bun run e2e --flow connect-board --device Medium_Phone
bun run e2e --help
```

Without a terminal, the workflow defaults to all. An ambiguous device choice requires `--device`
or `--watch`; the runner never chooses a different device midway through the run.
`--flow` alone selects the phone suite. It cannot be combined with all, watch, or Public Ride.
All means the six Android validation suites, excluding screenshot capture, preview tours,
performance measurements, and iOS tests.

The watch and Public Ride suites require paired Google Play phone/Wear AVDs. Initial companion
pairing can require one manual "Pair with emulator" action, described in
[watch emulator setup](../docs/agents/watch-emulators.md). Public Ride E2E requires the sibling
`../vescape-server` checkout with Bun dependencies installed, or `PUBLIC_RIDE_SERVER_DIR`.
Missing Maestro or server prerequisites are handled before builds.

For a fast phone rerun against an already prepared app with Metro, Virtual Hub, and the fixture server still running:

```sh
bun run e2e:run --device Medium_Phone
bun run e2e:run --device Medium_Phone --flow connect-board
```

`e2e:run` runs public phone flows in `e2e/flows/*.yaml` (or UI showcase flows in `e2e/flows/ui/*.yaml` with `--suite ui`), excluding `_` helpers. It defaults to port 8081; set `E2E_METRO_PORT` to reuse another Metro.

The setup-board flow clears app state, discovers `E2E VESC Board` through Virtual Hub, reviews and saves its Direct link, names it `E2E Board`, adjusts the battery config, skips alert customization, and saves. It then connects the saved board and checks that telemetry appears.

Because this repo currently installs an Expo development build, the launch helper waits for the Expo dev-client launcher, then opens this run's Metro URL directly. The dev-client config hides the tools button, skips onboarding, and prevents the dev menu from opening at launch. Those settings are native config plugin values, so rebuild the Android app after changing them.

## Phone E2E on iOS

On a Mac with Xcode and an installed iOS simulator, run the five shared phone flows with:

```sh
bun run e2e --platform ios --device 'iPhone 17'
bun run e2e --platform ios --device 'iPhone 17' --flow setup-board
```

The iOS runner covers the shared phone suite. It boots the selected simulator, builds the
development app from this checkout, and starts Metro, Virtual Hub, and the fixture server. The flows reset development app data on the selected
simulator. Device names and simulator UDIDs are accepted. To rerun against an existing session, use
`bun run e2e:run --platform ios --device <simulator-udid>` with `E2E_METRO_PORT` and `EXPO_PUBLIC_VESCAPE_APP_VARIANT=development`.

## Watch E2E (Wear OS)

```sh
bun run e2e:watch --device Medium_Phone
```

Use a paired phone + Wear OS emulator with Google Play services. `--device` selects the phone
AVD; `WEAR_AVD` selects the watch AVD. Without overrides the shared picker prefers running AVDs.
First-time pairing may need the Wear OS companion's "Pair with emulator" action; see
[watch emulator setup](../docs/agents/watch-emulators.md).

This runs as part of the all-tests workflow or independently. It starts its own Metro and rebuilds/installs the current phone
development app and watch app, checks the real Data Layer link, and starts the thor301 recording
on the phone. A replay runs as the selected Board, so the ride link selects a saved Board, or saves
`Watch Ride Board` on a cleared phone first. The watch launches normally, without its standalone fixture replay. No database
backup is restored and navigation is skipped, so Directions is not a prerequisite.

Android UI Automator reads the watch's displayed speed and duty through accessibility. The test
requires nonzero speed and a subsequent speed change with both readouts still live. Stale readings,
placeholders, and another app's UI do not match. UI dumps and a screenshot are saved under
`.expo/watch-e2e/<timestamp>/` on success or failure. Setup, transport, and UI failures exit nonzero.
Maestro is not used here because its Android device discovery excludes the Wear emulator. Owned Metro processes and reverse tunnels are removed afterward; installed apps remain.
Apple Watch is not covered by this command.

## Public Ride E2E, phone + Wear OS

```sh
bun run e2e:public-ride --device Medium_Phone
```

Requires the sibling `../vescape-server` checkout with its Bun dependencies installed, Maestro,
and a paired phone + Wear OS emulator with Google Play services. Set `PUBLIC_RIDE_SERVER_DIR` for
another server checkout and `WEAR_AVD` for another watch AVD. The selected pair is used even when other emulators are connected. Initial pairing follows [watch emulator setup](../docs/agents/watch-emulators.md).

The command owns an isolated Metro and a local server process on temporary ports. It rebuilds
both current development apps and sets emulator GPS. Phone state is cleared before starting the
Mirror, with location, nearby-device, activity and notification permissions granted for the test. The UI
flow preserves that state and the established phone/watch connection. It mounts
the server's real Public Ride relay, protocol validation, version gate, and App Status routes using
`MemoryStore` and the server's discarding ride history and Ride Store. No database, Redis, Clerk, server
credentials, JS native fake, or watch fixture replay are used. The sibling server revision is the
implementation under test.

Accounts are stubbed, not authenticated: `scripts/lib/publicRideAccounts.ts` fixes a phone and a peer
Account, each with a Device Token and nick. The host resolves those tokens for the relay and answers
`/api/account`, `/api/rider-profile`, `/api/friends` and rider-stats uploads for them. The phone build
receives its token through `EXPO_PUBLIC_E2E_DEVICE_TOKEN` and `EXPO_PUBLIC_E2E_ACCOUNT_ID` and
provisions the native credential at startup instead of signing in with Clerk.

A simulated WebSocket peer rides public nearby. Maestro turns the phone's Public Ride to Always and
shares without a board. The peer must receive native phone GPS presence without a Board Session, and the
phone's Nearby list and the watch's roster must show the peer and its battery. Changing the peer's
presence must update the phone battery and the wrist battery/distance. The peer's Rider Signal must
appear and clear on the phone's Nearby row. The phone's Rider Signal and Ride Hazard, sent from the
signal picker, must reach the peer and clear there. Turning the phone off must remove it from the
peer's nearby riders; the peer then turns off, which must remove it from the phone and the watch roster.

Android UI Automator checks the Wear UI; Maestro drives the phone. Logs, the peer's protocol
transcript, phone Maestro artifacts, and watch XML/screenshots are saved under
`.expo/public-ride-e2e/<timestamp>/`. Failures exit nonzero. Owned server/Metro processes stop and their ADB reverse tunnels are removed on success or failure; installed apps remain. Already running emulators are left running. This suite is separate from smoke, Virtual Hub
phone E2E, and `e2e:watch`. Apple Watch, BLE reception, reconnect, friends, timed Public Rides, a peer Ride Hazard on the
phone map and Privacy Zone suppression are outside this flow.

## Cloud Sync E2E

```sh
bun run e2e --suite sync --device Medium_Phone
bun run e2e:sync --device Medium_Phone
```

Requires an Android emulator (the suite toggles Wi-Fi with `adb shell svc wifi`), Maestro, local
Postgres, and the sibling `../vescape-server` checkout with the `realign-sync-schema` work
(`0030_realign_sync_schema.sql`) and its Bun dependencies installed. Set `SYNC_E2E_SERVER_DIR` for
another checkout. `SYNC_E2E_DATABASE_URL` defaults to `postgres://localhost:5432/vescape_sync_e2e`;
the suite creates that database when missing, drops and re-migrates its public schema on every run,
and refuses any database whose name does not end in `_e2e`.

The command owns an isolated Metro, a Virtual Hub with `E2E VESC Board`, and a local server process
that mounts the server's real Sync routes and Postgres Sync store. Two fixed Accounts with Device
Tokens (`scripts/lib/syncE2eAccounts.ts`) are inserted into Postgres; the build provisions the first
through `EXPO_PUBLIC_E2E_DEVICE_TOKEN` and `EXPO_PUBLIC_E2E_ACCOUNT_ID`.
Durable changes are written through `vescape://e2e-seed?flow=sync-*`
so they take the same native write and sync-log path as the app's own screens. The runner reads
Postgres through `GET /api/sync/:table` and the phone through a pulled copy of `vescape.db`.

In order, one run checks:

1. With Wi-Fi off and rides sync at its default (off), the core tier (the Board, Board settings, an
   app setting and a tune profile) reaches Postgres right after sign-in while the Privacy Zone stays
   on the phone; the Sync screen shows Synced with both switches off.
2. Enabling rides from the Settings Drawer's "Never lose a ride" banner persists
   `syncRidesEnabled` and uploads the Privacy Zone; turning on Sync over Wi-Fi only persists
   `syncWifiOnly`; phone-local keys (`syncRidesEnabled`, `syncWifiOnly`,
   `syncRidesBannerDismissed`, `maintenanceJob.*`) never reach Postgres; both surfaces show Synced
   with nothing pending, and `sync_binding`/`sync_cursors` advance.
3. After a restart with a Wi-Fi-gated rides change pending, the banner stays hidden, both switches
   stay on, and the change lands only after Wi-Fi returns.
4. A four-minute Virtual Board ride uploads a sealed chunk while still riding; afterwards every local
   chunk is on the server with a payload, plus track points, minute buckets, markers and diagnostic
   events.
5. A Favorite pinned on a middle minute survives deleting the whole ride range on phone and server;
   other chunks and track points in the range are gone from both.
6. Deleting the Board sets `boards.deletedAt` while its telemetry and tune profile stay.
7. A Local DB Restore clears `sync_actions` and rebinds without duplicating server rows; switching to
   the second Account rebinds, resets rides opt-in, keeps the first Account's local data offline, and
   uploads only post-switch changes while leaving the first Account unchanged.

Maestro artifacts, the server log and the server revision are saved under
`.expo/sync-e2e/<timestamp>/`. Failures exit nonzero. Owned server, Metro and Virtual Hub processes
and their ADB reverse tunnels are removed and emulator Wi-Fi is re-enabled on success or failure.
The live progress ring and Settings trigger animation are not asserted; MaintenanceRunner contention
is covered only by the mid-ride upload and the all-chunks-mirrored check.

## Component-library smoke

`e2e/flows/ui/components.yaml` opens the buttons preview and exercises the IconButton progress ring. It preserves app data and lives in the `ui` suite (`bun run e2e --suite ui`).
Run it directly against a development app already connected to Metro for the current workspace:

```sh
maestro --device emulator-5554 test -e APP_ID=app.vescape.dev e2e/flows/ui/components.yaml
```

Confirm the device appears in Metro's `http://localhost:8081/json/list` before using
this as evidence for local changes. Run in both light and dark app appearances when
changing adaptive colors. Visible preview assertions catch render failures even when
the reconciler error is missing from logcat. This is a smoke check, not coverage of
every showcase state.

## Drawer controls regression

```sh
bun run e2e --flow edge-drawer-controls --device Medium_Phone
```

The drawer showcase has deterministic long, short, and empty pages on both edges. This flow
switches pages repeatedly while open, checks that the first row returns, scrolls with the header
and footer pinned, and exercises content dismissal, grabber dismissal, controlled close, Android
Back, backdrop close, and reopening. A small content pull must spring back; a fling from inside
the list must stop at its start before a fresh gesture can dismiss it.

Maestro captures a reference of each open drawer during the run and compares the whole modal
after returning to the same page or releasing the small pull. The 99% image match catches height,
position, and opacity changes without maintaining device-specific golden images. References and
failure diffs are saved in Maestro's run artifacts. These comparisons check restoration of the
rendered state, not animation smoothness or the correctness of the initial reference itself.

`edge-drawer-focus` also checks row 1 through ScrollView expansion and reopening, FlatList focus
on row 80 outside the initial render window, and rows arriving after opening. Emptying and
refilling the late list must restore the same rendered height and opacity.
Both flows live in `e2e/flows/ui/` and run under `bun run e2e --suite ui`.

## Seeded live telemetry

The performance harness starts Virtual Hub and serves the fixture backup. Its private
`_perf-home.yaml` flow clears app state and opens `vescape://e2e-seed?flow=connect-board`.
The seed route saves `E2E Board` in native SQLite, and the flow connects it to Virtual Hub.
The live screen receives telemetry through the native Board Session. The history flow restores
the fixture backup into native SQLite.

Measure a seeded telemetry screen with the bundled harness:

```sh
bun run perf --label telemetry --seconds 20
```

The harness runs `_perf-home.yaml` by default, resets `gfxinfo`, then records frame stats and
best-effort per-thread CPU. After manually preparing the same screen, skip setup with:

```sh
bun run perf --label telemetry --seconds 20 --no-setup
```

## Smoke

`bun run e2e:smoke` walks the screens a rider actually opens — live telemetry, custom alerts alongside persisted presets,
map modes, Ride History, Profile stats, and the add-board wizard — and asserts on them on Android
and iOS.

```sh
bun run e2e:smoke                      # picks a device, builds, runs every flow
bun run e2e:smoke --no-build           # reuse the smoke build already installed
bun run e2e:smoke --flow 03-history    # build and run one flow
bun run e2e:smoke --no-build --flow 02-alerts-speed # speed alerts against an installed smoke build
bun run e2e:smoke --device <serial>    # skip the picker
bun run e2e:smoke --platform ios       # use an iOS simulator
bun run e2e:smoke --build-only --output .expo/smoke/app.apk
bun run e2e:smoke --app .expo/smoke/app.apk --flow 03-history
```

`02-alerts-battery` selects HEV effects, previews its Warning sound, and overrides the matching Radio
voice with Nicole. It then checks battery presets: Normal and Safe expand to their
charge-percentage voice points, the battery preview completes with the selected sound settings,
Safe survives reopening, and Off disables preview. It restores battery Normal before returning
home. `02-alerts-speed` saves a custom speed Geiger rule, changes Normal → Safe → Off, and reopens
Speed to check that the custom range and Off selection survive navigation, then restores Normal.
They are separate flows because together they outlast the Android emulator job's step timeout.
This is playback and continued navigation coverage, not an assertion on audible output or every
pack/voice combination.
Each runner invocation restores fresh fixtures; this checks native writes
and screen reopening, not persistence across app restarts.

CI builds one Release artifact per platform without booting a device. Each platform's flows
then run in parallel jobs, each installing that artifact and starting a fresh fixture session.
The iOS app travels in a tar archive to preserve its bundle permissions and symlinks. Gradle's build
cache and iOS CocoaPods dependencies are separate from app artifacts. iOS caches the compiled
simulator app by native fingerprint, runner architecture, Xcode, and simulator SDK. Matching runs
use Expo repack to refresh JavaScript and assets, preserve bundle links, and ad-hoc sign the app
with its original simulator entitlements. Native sources, dependencies, plugins, shared resources,
build recipes, or native environment changes require a full build. Fingerprint failures also use
a full build without saving an app cache. Cache restores require an exact match; Xcode compiled
output is not transferred between fresh checkouts.

If repacking fails, CI warns and falls back to a full build, including CocoaPods restoration.
The full build must succeed before any app is uploaded. An existing native cache entry is immutable
and is not overwritten on fallback; repeated failures require deleting that entry in GitHub Actions.
A JavaScript export error may therefore fail twice, once during repack and again in the full build.

The workflow discovers public flow files through `bun run scripts/smoke.ts --list-flows`, so a new
flow automatically joins both platform matrices. Manual dispatch can select one flow and/or one
platform. Failed jobs retain their own Maestro diagnostics; one failure does not cancel siblings.
Pushes gate on Android only; iOS smoke runs by manual dispatch because hosted macOS XCTest startup
is too flaky to gate on. Android boots the emulator in parallel with setup, since a fresh image can
sit in Data Migration for minutes.
Each job runs boot and its selected flow in one Maestro session, so iOS starts XCTest only once.
Android smoke launches the prepared app through `adb am start -W` with a 60-second timeout, then
Maestro checks readiness. This avoids its [unbounded Android launch/permission calls](https://github.com/mobile-dev-inc/Maestro/issues/3658);
fixture reset and permission grants still happen before launch.
Boot handles the known Pixel Launcher ANR dialog on hosted Android images between bounded
telemetry waits. It does not dismiss Vescape's own ANR or weaken the telemetry assertion.
Android keeps the Pixel 6 layout in dp at a lower render resolution for the software GPU.
Smoke flows use known exit controls and bounded settling waits, then assert the destination;
continuously animated telemetry does not need to become visually idle before every tap.

Smoke and screenshot capture use a Release build, a restored SQLite fixture, and a Debug
Recording replayed through the native telemetry pipeline. Phone E2E uses a development build
with Virtual Hub and native SQLite.

Quick suite map:

- `bun run e2e:smoke` (`--suite smoke`, `.github/workflows/smoke.yml`): Release build + SQLite fixture + Debug Recording replay.
- `bun run smoke:core` (`.github/workflows/smoke-core.yml`): Debug build + Virtual Hub + native bridge assertions (no Maestro).
- `bun run e2e --suite phone`: Debug build + Virtual Hub + real SQLite Maestro flows (`e2e/flows/*.yaml`).
- `bun run e2e --suite ui`: Debug build Maestro UI component/drawer flows (`e2e/flows/ui/*.yaml`).

Simulator boot has two CI-specific requirements. The iOS runner ad-hoc signs the built app with a
stable simulator application identifier and keychain group; an unsigned app throws OSStatus
`-34018` when reading Device Tokens. No developer certificate is needed. Android smoke builds
currently disable GWP-ASan to work around a CI crash in its unwinder during Hermes startup.
Normal and screenshot builds retain the default GWP-ASan setting. Native sync tracks the smoke
flag so switching modes regenerates the manifest. Remove this workaround once the runtime crash
is resolved; a passing smoke run does not validate GWP-ASan compatibility.

The Release smoke build sets `EXPO_PUBLIC_SMOKE=1`. Its `05-add-board` flow uses
`smokeFakeScan` to discover a board and exercises the offline path when the native BLE probe fails.

Smoke replays `replay-thor301-1hz.jsonl`: the same 13-minute ride as `replay-thor301.jsonl`, thinned
by `scripts/thin-replay-fixture.ts` to one telemetry frame and one heading per second. At the
recorded ~15 Hz the live screens never settle on a CPU-rendered CI emulator, and every Maestro
hierarchy read stalls for seconds; the battery alert flow ran past its 15-minute step limit. Rerun
the script after changing the source recording.

The replay recording has to outlast the flows that need it, and a full pass can run longer than 13
minutes. Flows 01-04 finish inside the window; `05-add-board` is written to work whether the session
is still up or has already ended on its own.

In a local full pass, flow order is load-bearing. `05-add-board` runs last because saving a board hands it to the
connection manager, which goes at the real BLE stack, finds nothing, and takes the replay session
down with it. That flow therefore asserts the wizard and the durable write, not a connection; the
board-connect path stays covered by the E2E suite's `connect-board`.
CI's isolated flow jobs each restore their own fixtures, so add-board cannot interrupt another
flow's replay.

Waits are on things the app renders, never on `waitForAnimationToEnd`. A live telemetry screen never
stops animating, so that command spends its whole timeout every time. `e2e/flows/fixture/_boot.yaml`
waits on `battery-bar` (only present once the session is delivering) and the map flow waits on each
mode's own exit control.

`map-settled` — the marker `MainMap` publishes from Mapbox's idle event — is _not_ used, despite
looking made for this. It never appears in Maestro's view hierarchy even with the map fully drawn,
and it has no caller anywhere in the repo, so it appears never to have worked. Fixing or deleting it
is a follow-up.

Maestro itself is the slow part of a smoke run, and it is not something the flows can tune away.
`hierarchyBasedTap` waits for the view hierarchy to stop changing before it trusts a tap, and on
these screens `accessibilityText` carries live values (`"93%, 80.0V"`), so it never does — a single
tap on the telemetry screen can cost 20-40s. That is the price of asserting against a live UI rather
than a frozen fake.

`e2e/flows/fixture/` holds what the two runs share: the boot, the return-to-home dismissal ladder
and the map reveal gesture.

Rules the flows follow:

- Live values never reach Maestro's hierarchy: gauges and chart titles are drawn in Skia and the
  strip formats through `TickText` on the UI thread. Assert controls, tabs and row wrappers, never a
  live number.
- Dismiss through on-screen controls, not `back`. Overlays (map, weather, legal limits, History) are
  view states, iOS has no hardware back for them, and Maestro's `back` does not close a JS drawer.
  The same taps on both platforms keep one flow per panel.
- `_home.yaml` probes with instantaneous `when: visible:` checks and ends on `battery-bar`. A caller
  hands it a settled screen: after closing a sheet, wait until the sheet is gone and the header is
  back. Each caller settles its own screen; a blanket settle there would be charged twice.
- Taps on a live dashboard can be swallowed. Retry only idempotent navigation (History, speed
  detail, ending the replay) and stop retrying once the destination is open.
- The map reveal swipe (`_map-mode.yaml`) is slow and retried: `MapRevealGesture` runs on the JS
  thread next to replay telemetry, a fast swipe drops motion events short of the 120 dp reveal, and
  a failed attempt springs back to the start.
- iOS merges labels: a settings row reads as title plus hint, the board name row as
  `<value>, Name your board`, the selector pill as `<name>, board selector`. Match with a trailing
  `.*` or an id.
- Text matching ignores case, and `assertVisible` means inside the viewport: scroll to anything
  below the fold, such as the add-board link-failure actions.
- `clearState` drops the dev client's cached bundle, so `_launch.yaml` allows a cold Metro fetch.

## Store screenshots

`e2e/flows/screenshots/*.yaml` capture the nine store panels from the real app, driven by
`scripts/screenshots.ts`:

```sh
bun run screenshots                 # asks for platform, then device
bun run screenshots --platform ios  # skip the platform picker
```

The bare command asks for the platform first (Android / iOS / Both), then the device. "Both" is a
deliberate choice rather than the default: the runs are sequential, so a whole Android pass — build,
nine panels — happens before iOS starts.

One flow set drives both platforms. The runner passes `OUT_DIR` to Maestro
(`screenshots/android` or `screenshots/ios`), so the panel list, order and filenames are identical
and the two sets can be compared side by side. The flows never use `back`: they dismiss through the
same on-screen controls a rider taps (`weather-exit`, `legal-limits-exit`, `history-back`,
`header-back`, `map-exit`, drawer backdrops), because Android's hardware back has no iOS equivalent
for overlay view states. Anything genuinely platform-specific lives in `scripts/lib/androidCapture.ts`
and `scripts/lib/iosCapture.ts` behind the `CaptureDriver` contract, not in a second flow set.

Both runs pin the device to Wrocław old town (`CAPTURE_LOCATION`): `xcrun simctl location set` on
iOS, `adb emu geo fix` on an Android emulator. Replay does own position — the recording's GPS fixes
are replayed alongside its chunks — but the pin still decides the backdrop before the first replayed
fix lands, and without it the two sets stop being comparable at boot. A physical Android device keeps its own location — mocking it would mean
installing a provider app.

iOS captures on an **iPhone 17 Pro Max simulator** (1320x2868, the 6.9" size App Store Connect
requires; Apple downscales to the rest). A physical device is not an option — `simctl status_bar`,
which pins the clock, battery and signal for the whole run, has no device equivalent. The fixture
zip is copied straight into the simulator container
(`xcrun simctl get_app_container <udid> <bundle> data` → `Documents/`); Android pushes it to the
app's external files dir with `adb`.

A screenshot build is a **Release** build with `EXPO_PUBLIC_SCREENSHOTS=1`. It uses
the native module and suppresses developer chrome (REC, no-board pill, render-rate warning).

Data comes from two existing mechanisms, no new native code:

- durable (history, boards, tunes, alerts): a backup zip at `shared/fixtures/screenshot-db.zip`,
  staged into the app's fixture dir (`src/config/fixtureSession.ts`) and restored by
  `restoreDatabase` on startup — Room on Android, GRDB on iOS, already `@parity` peers.
- live (home hero panel): `startDebugReplay` plays a recording as the selected Board through the real session (ADR 0048).

`screenshots/` is gitignored; the fixture zip is committed. It is generated from a real backup by

```sh
bun run scripts/sanitize-db-fixture.ts <backup.zip> [--rides 2]
```

which keeps the last rides, drops diagnostics, Privacy Zones, Board Warnings, favorites and every
other board, renames the board/tunes/rider and the device MAC, then rebases every timestamp so the
newest ride reads as today. Re-run it when the dates look stale. Without the zip the run still
works, with empty history.

Fixture names travel as build-time env (`EXPO_PUBLIC_FIXTURE_REPLAY`, `EXPO_PUBLIC_FIXTURE_DB`)
rather than a manifest file the app reads. On Android `expo-file-system` sandboxes paths outside the
app's document and cache directories, so it cannot read the external files dir the runner pushes
into — only native `restoreDatabase` can, via a `ContentResolver` open.

Iterate on one panel:

```sh
bun run screenshots --panel 4
```

The device picker is the same arrow-key list as the platform one (↑/↓ or j/k, Enter, Esc to cancel):
attached devices and existing AVDs with their resolutions on Android, available simulators on iOS. It warns when the
chosen device is not the store size (1080x2400 for Play, iPhone 17 Pro Max for App Store Connect).
`--device <serial|udid|name>` skips the picker and needs an explicit `--platform`.

It builds the screenshot build every run by default, because the installed package id alone cannot
distinguish one from an ordinary dev install and capturing against the wrong build produces a run
that goes nowhere. Pass `--no-build` to reuse what is installed once you have a screenshot build on
the device.

Other flags: `--replay <name>` (default `replay-thor301`), `--platform android|ios|both` (default `both`).

Replay Warmup prefills the first six minutes: they are fed into live display state up front,
stamped back from the start, and playback continues at 1× from there (ADR 0048). The replay
recording must be at least as long as the whole run, warmup included.

## App preview videos

`bun run preview` records a Release fixture build with the platform recorder, then exports H.264
MP4 footage for a landing page or promo. It reuses screenshot device preparation and the sanitized
history database. `EXPO_PUBLIC_PREVIEW=1` selects dark appearance and prefills the first seven
minutes through the same Replay Warmup prefill used by screenshots. The map opens on the
later western stretch with an established trail and filled charts, then plays recorded BLE/GPS at 1×.
Normal rider controls, including REC, remain visible.

```sh
bun run preview --platform ios --device 'iPhone 17 Pro Max'
bun run preview --platform android --device Medium_Phone
bun run preview --platform ios --scene ride --no-build
```

The default `tour` scene rides for 5 seconds, opens the live telemetry drawer, returns to the map for
25 seconds, then visits history and two ride details with readable pauses. `--scene ride` captures a minute of the moving dashboard for a landing-page
hero. `--scene store` captures a shorter tour for the App Store. `--platform both` runs iOS
then Android; omit the platform to pick. `--replay <name>` changes the recording baked into the
build. `--no-build` requires a preview build from the current workspace, not a screenshot, smoke,
development or production app.

Android takes always film the Wear emulator too, with no pairing. Before the take the script boots
the Wear AVD when none is running (`WEAR_AVD=<AVD>` picks it) and installs the current watch app
(`wear.ts install`). At the take's start it launches the watch on `watch-preview.jsonl`: the same
recording reduced to watch lanes, on its real GPS track with map tiles along it. The watch starts
where the phone is: the phone logs `replay playback started … wallMs=` and the watch takes that as
`--el replayEpoch`. Both emulators run on the host clock, so the two stay in step.

The watch video is saved next to the phone's as `watch-*-raw.mp4` and `watch-*-web.mp4`. The watch
is kept awake for the take and returned to its normal timeout after. After changing the recording,
regenerate the watch fixtures with `bun scripts/generate-watch-fixtures.ts` (new tiles need
`EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN`). To view the watch replay alone: `bun run scripts/wear.ts replay preview`.

Two standalone scenes cover landing-page feature sections:

```sh
bun run preview --platform ios --scene history --no-build
bun run preview --platform ios --scene board-alerts --no-build
```

`history` browses the ride overview and detail, toggles duty cycle and motor temperature, pinches the
charts, scrubs telemetry, opens full-screen graphs, and saves a named Favorite. `board-alerts`
changes speed and duty alert presets, expands the live telemetry strip, scrolls through its metrics,
and opens the live IMU dial and charts. These scenes use `bunx agent-device@0.21.23` for native input,
including real two-finger pinch gestures that Maestro cannot express. Platform recording and fixture
preparation are shared with the other scenes. Device automation startup remains outside the footage,
and the owned automation session closes after each take.

The runner sets native device appearance to dark before launch and restores it after the take.

For `tour`, `ride`, and `store`, Maestro starts/stops recording through a temporary host-local
callback after app setup. XCTest
startup and fixture restore stay outside the footage. Android also settles the emulator replay
backlog and map tiles before recording. Dwell callbacks keep screens readable without
waiting for continuously changing telemetry to become idle. Android enables touch indicators and
restores the prior setting on exit. Both platforms retain normal animation speed.

Outputs live under gitignored `previews/<platform>/<scene>/` with unique names. iOS retains the raw
MOV. The `store` scene additionally exports the full take at 886×1920, 30 fps, H.264 and checks
the 15–30 second App Store range, keeping footage for editing if the take is outside it. It never truncates or
accelerates the narrative to make it fit. Both platforms export a smaller silent 720-pixel-wide web MP4 with fast-start metadata.
Android retains its original full-resolution MP4. The iOS App Store export has a silent stereo AAC
track; the raw MOV has no audio. The Android recorder has a 180-second cap; Play promo delivery requires a
YouTube URL rather than uploading this file. Music, titles, cuts and publishing are separate work.

Requires `maestro`, `ffmpeg` and `ffprobe`, plus `adb` for Android or Xcode's `simctl` for iOS.
