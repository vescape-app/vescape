# E2E

Maestro flows drive the installed app like a user: tap, type, assert visible UI. Store screenshots
and preview videos share the fixture setup but are not tests; see
[store capture](../docs/agents/store-capture.md).

## Pick a command

| Changed or checking                                                          | Command                                              | Build                |
| ---------------------------------------------------------------------------- | ---------------------------------------------------- | -------------------- |
| Native bridge against Virtual Hub, no Maestro                                | `bun run e2e --suite core`                           | Debug + Virtual Hub  |
| Screens over restored data and live telemetry: alerts, map, History, profile | `bun run e2e --suite smoke --flow 03-history`        | Release + fixtures   |
| Board setup, connect, board editing, seeded History, Places                  | `bun run e2e --flow connect-board`                   | Debug + Virtual Hub  |
| Reusable components and drawers                                              | `bun run e2e --suite ui --flow edge-drawer-controls` | Debug                |
| Launch, stop, restore, notification, Auto start and map restart              | `bun run e2e --suite connect --flow auto-start`      | Debug + Virtual Hub  |
| Watch telemetry                                                              | `bun run e2e --suite watch`                          | Debug, phone + Wear  |
| Public Ride, Rider Signals, Ride Hazards                                     | `bun run e2e --suite public-ride`                    | Debug, phone + Wear  |
| Cloud Sync                                                                   | `bun run e2e --suite sync`                           | Debug + local server |
| Shared phone or core flows on iOS                                            | `bun run e2e --platform ios --device 'iPhone 17'`    | Debug                |
| Connect lifecycle cases on iOS (includes `resume-after-kill`)                | `bun run e2e --platform ios --suite connect`         | Debug + Virtual Hub  |

- Run one flow, not a suite, while iterating. Leave out `--flow` for the whole suite; `--all` runs all
  eight Android suites one after another, because each installs its own build on the same phone.
  Pass `--list` with `--suite core|smoke|phone|ui|connect` to list the cases or flows in that suite.
- `bun run smoke:core` runs the same `core` cases against a dev app already attached to Metro (used by
  `.github/workflows/smoke-core.yml` and fast local reruns).
- Without a terminal nothing can prompt: pass `--suite`, `--device <AVD or serial>` and, for the watch
  suites, `--watch <Wear AVD>`. `bun run e2e --help` lists the rest.
- Every run resets the selected app's data. A lock rejects a second `bun run e2e` in this workspace.
- A failed suite does not stop the rest: failures are listed at the end and the exit code is non-zero.
  Ctrl-C stops the run. Servers and ADB tunnels the run started are removed either way.
- Local smoke, phone and UI runs give up early: 2 minutes without Maestro progress, 5 minutes per flow, or 2 minutes for a
  started app to reach Metro. The message names the log folder. CI allows more
  (`scripts/lib/maestroRun.ts`). Keep a single wait in a flow under 2 minutes.
- Maestro is pinned in `.maestro-version`; `bun run maestro:setup` installs that version.

## Rerun fast

| Edited                    | Do                                                                                                   |
| ------------------------- | ---------------------------------------------------------------------------------------------------- |
| Any flow YAML             | `maestro check-syntax <file>` first. It takes a second and needs no device.                          |
| Smoke flow YAML only      | `bun run e2e:smoke --no-build --flow <name> --device <serial>` reuses the installed smoke build      |
| App code, smoke flow      | Rebuild: the bundle is baked into the Release build, so `--no-build` would test the old code         |
| UI flow or component code | `bun run e2e:run --suite ui --flow <name> --device <serial>` against a dev app already on this Metro |

`e2e:run` starts nothing itself. Set `E2E_METRO_PORT` when Metro is not on 8081, and check that the
device is listed in `http://localhost:8081/json/list`, or the run proves nothing about local code.
Phone flows also need Virtual Hub and the fixture server, which `bun run e2e --suite phone` starts and
then stops when it finishes, so rerun those with `bun run e2e --flow <name>`.

## Debug a failure

Look at the screenshot and the view tree before forming a theory. A log line saying an element is
"not visible" does not say why.

```sh
ls -t ~/.maestro/tests | head -1                                   # newest local run
gh run list --workflow smoke.yml --status failure --limit 5        # CI, kept 14 days
gh run download <run-id> --pattern 'maestro-debug-*' --dir <new empty dir>
```

Files sit in hidden folders, so use `find <dir> -type f`:

| File                         | Shows                                              |
| ---------------------------- | -------------------------------------------------- |
| `screenshots/step-NNN-*.png` | What was on screen when the step failed            |
| `screen-hierarchy/*.json`    | What Maestro could see: ids, text, bounds          |
| `logs/maestro.log`           | Step timing; grep `RUNNING`, `COMPLETED`, `FAILED` |
| `logs/device-logcat.txt`     | App and system log for the same moment (Android)   |

Compare the first two:

- **On screen but not in the tree:** another window owns the tree. If only bare `ViewGroup`s sit under
  `android:id/content`, an `EdgeDrawer` modal is open but still transparent. That is an app fault, so
  a longer wait or a retry only hides it. A system dialog looks similar but shows its own text.
- **Neither on screen nor in the tree:** the app is somewhere else. An earlier tap or swipe was lost or
  landed on the wrong thing; look at the previous step.
- **Label renamed in the app:** search `e2e/flows` for the old text. Fix it with a `testID`.
- **Everything slow, `Skipped N frames` in logcat:** the CI emulator renders on the CPU. Compare the
  step's time with a passing run before raising a timeout.

`maestro --device <serial> hierarchy` prints the current tree of a running app.

## Write a flow

- Select by `testID`. Text breaks on copy changes and iOS merges labels: a settings row reads as title
  plus hint, the board selector as `<name>, board selector`. If text is unavoidable, allow a trailing
  `.*`. Matching ignores case.
- After a tap that navigates, wait for something on the destination. After closing a sheet, wait until
  it is gone before the next tap.
- Never use `waitForAnimationToEnd`: live telemetry never stops, so it always runs to its timeout. Put
  `waitToSettleTimeoutMs: 1000` on taps over live screens for the same reason.
- Never assert a live number. Gauges and chart titles are drawn in Skia and `TickText` formats on the
  UI thread, so the values are not in the tree. Assert controls, tabs and row wrappers.
- Taps on the live dashboard can be swallowed. Retry only navigation that is safe to repeat, and only
  tap while the source control is still visible.
- Leave through on-screen controls, not `back`. Overlays are view states, iOS has no hardware back, and
  Maestro's `back` does not close a drawer.
- `assertVisible` means inside the viewport; scroll to anything below the fold.
- Reuse the helpers: `_launch.yaml` (clears state, connects to Metro), `fixture/_boot.yaml`,
  `fixture/_home.yaml` (pass `HOME_EXIT_ID` when the exit is known), `fixture/_history.yaml`,
  `fixture/_settings.yaml` (pass `SETTINGS_SECTION`, such as `sounds`),
  `fixture/_map-mode.yaml` (slow swipe with retries: fast ones drop motion events). A leading `_` keeps
  a file out of suite runs.
- Seed state with `vescape://e2e-seed?flow=<name>` (`src/app/e2e-seed.tsx`) in debug suites instead of
  tapping through setup.

## Suites

### Smoke

A Release build with `EXPO_PUBLIC_SMOKE=1`, the restored fixture database, and a Debug Recording
replayed through the native telemetry pipeline.

- A new file in `e2e/flows/smoke/` joins the CI matrix by itself. Keep each flow well under the job's
  15-minute limit; that is why the alert checks are two flows.
- In a full local run order matters. `05-add-board` is last because saving a board starts a real BLE
  connection, which ends the replay. In CI every flow gets fresh fixtures.
- The replay lasts 13 minutes, and a full local run can outlast it. `05-add-board` works either way.
- `replay-thor301-1hz.jsonl` is thinned so a CPU-rendered emulator can keep up. Regenerate it with
  `scripts/thin-replay-fixture.ts` after changing the source recording.
- The main map and background blur are off unless a selected flow includes `_map-mode.yaml`, because
  both are heavy on CI's software GPU. The runner stages a `low-graphics` file beside the fixtures and
  the app shows "Map unavailable" and solid sheets. A full local run includes `02-map`, so there
  everything stays on.
- `05-add-board` finds its board through `smokeFakeScan` and covers the offline path. Connecting to a
  board is covered by `connect-board`.
- The smoke build disables GWP-ASan to avoid a CI crash during Hermes startup, so a pass says nothing
  about GWP-ASan.

### Phone and UI

Phone flows are `e2e/flows/*.yaml`, UI flows `e2e/flows/ui/*.yaml`. The Virtual Hub board is
`E2E VESC Board`; the saved one is `E2E Board`. Dev-client launch settings are native config plugin
values, so changing them needs a rebuild. Check adaptive colour changes in both light and dark.

The drawer flows compare screenshots taken within the same run, so they catch changes in height,
position and opacity, but not animation smoothness or a wrong first frame.

### Connect

In-app Virtual Hub and native bridge lifecycle cases (`scripts/lib/connectCases.ts`) run through
Metro inspector without Maestro: launch auto-connect, manual disconnect gate, hidden app waiting,
stop while loading, replay stop, iOS restore after kill, Android notification actions, companion
Auto start, exit restart window, and map camera stability across restarts. Use `--suite connect
--list` (with optional `--platform ios`) to list cases and `--flow <name>` to run one.

### Watch and Public Ride

Both need a paired phone + Wear emulator with Google Play; see
[watch emulators](../docs/agents/watch-emulators.md) for pairing. UI Automator reads the wrist, because
Maestro does not support Wear. Artifacts go to `.expo/watch-e2e/<timestamp>/` and
`.expo/public-ride-e2e/<timestamp>/`.

- **Watch** replays a recording on the phone and requires a positive speed on the wrist, then a changed
  one, so a cached frame cannot pass.
- **Public Ride** mounts the real relay from `../vescape-server` (or `PUBLIC_RIDE_SERVER_DIR`) with
  in-memory storage and stub Accounts from `scripts/lib/publicRideAccounts.ts`. A simulated peer checks
  presence, Rider Signals and Ride Hazards in both directions. Friends, timed rides, reconnect and
  Privacy Zone suppression are not covered.

### Cloud Sync

Needs an emulator (it toggles Wi-Fi), local Postgres, and `../vescape-server` with dependencies (or
`SYNC_E2E_SERVER_DIR`). `SYNC_E2E_DATABASE_URL` defaults to
`postgres://localhost:5432/vescape_sync_e2e`. The schema is dropped on every run, and any database
whose name does not end in `_e2e` is refused. Artifacts go to `.expo/sync-e2e/<timestamp>/`.

The local server skips the minimum app version for sync (`syncBlock`): between a server change and the
app release, the working tree still reports the previous version.

The run covers the core tier, opting in to ride sync, Wi-Fi-only sync, upload during a ride, Favorites
surviving ride deletion, Board deletion, Local DB Restore and switching Accounts. The steps are in
`scripts/sync-e2e.ts`. The progress ring and Settings trigger animation are not asserted.

### iOS

`--platform ios` runs the shared phone suite on a simulator by default, `--platform ios --suite
connect` runs the iOS connect lifecycle cases (including `resume-after-kill`), and `--platform ios
--all` runs both. `e2e:run` works there with the simulator UDID and
`EXPO_PUBLIC_VESCAPE_APP_VARIANT=development`.

## Smoke in CI

`.github/workflows/smoke.yml` builds once per platform, then runs each flow in its own job. Pushes to
`dev` gate on Android only, since hosted macOS XCTest startup is too unreliable. Run one flow with:

```sh
gh workflow run smoke.yml --ref dev -f flow=03-history -f platform=android
```

- The Android build takes about 9 minutes with a Gradle cache and 22 to 26 without. Only `dev` saves
  Gradle caches, because pull request copies push them out of the 10 GB repository limit.
- Android launches through `adb am start` with a timeout to avoid
  [unbounded Maestro launch calls](https://github.com/mobile-dev-inc/Maestro/issues/3658). Boot closes
  the known Pixel Launcher "isn't responding" dialog, never Vescape's own.
- iOS reuses a cached native app when its fingerprint matches and only refreshes JavaScript. If that
  fails it does a full build, so a JavaScript export error can appear twice. A broken cache entry is
  never overwritten; delete it in GitHub Actions.
- The iOS app is ad-hoc signed with a keychain group. Unsigned, it fails with OSStatus `-34018` when
  reading Device Tokens.

## Performance

`bun run perf --label telemetry --seconds 20` prepares a connected live screen with `_perf-home.yaml`,
then records frame stats and per-thread CPU. Add `--no-setup` to measure the screen already open.
