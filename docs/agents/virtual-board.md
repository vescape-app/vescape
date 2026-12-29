# Virtual Hub and Virtual Boards

A **Virtual Hub** hosts independent **Virtual Boards** on your Mac. The debug app discovers them
alongside BLE boards. It runs the Board Probe and Board Session over WebSockets, so you can ride,
reconnect and write config without hardware. For recorded telemetry playback in the app, use
**Simulated Board** (`dev/replay`). See the [glossary](../../GLOSSARY.md).

## Run it

```bash
bun run virtual                              # 127.0.0.1:7878, one fixture board (replay-thor301)
bun run virtual --recording <name>           # first board from another fixture
bun run virtual --vesc 6.05 --refloat 1.3.1  # first board runs real firmware (see Firmware emulator)
bun run virtual --topology can-bridge:98     # first board's topology
bun run virtual --fw-list                    # print firmware and package entries and cached builds
bun run virtual --lan                        # bind 0.0.0.0 for a phone on Wi-Fi
```

Open the printed control page. Use the board switcher at the top of the left rail to choose the
board you want to drive. The URL hash stores that selection. **+ New board** adds a fixture or
emulated board. The power button toggles power, and **×** removes the board.

## Boards

Each Virtual Board has its own name, `vb:<slug>` id, RSSI, power, topology, ride model and backend.
The Hub adds a numeric suffix if the name's slug is already taken.

- **Backend.** A fixture board answers from a recording. An emulated board (`--vesc` or the
  page's emulated source) runs a VESC and Refloat pair in its own worker and takes input from the
  ride model every tick. Supply `--refloat` to choose a package, or omit it to use the last package
  in the manifest. Replay mode needs a fixture board.
- **Topology.** `direct` answers unwrapped commands and has no CAN bus: a `FORWARD_CAN` goes
  unanswered. `can-bridge[:<id>]` (default CAN id 98) puts a bridge in front: it answers an
  unwrapped `PING_CAN` with the controller's id and ignores other unwrapped commands; only
  `FORWARD_CAN` to that id reaches the controller. Fixture boards default to the fixture's
  transport, emulated boards to `direct`.
- **Auto start address (Android).** Companion associations need a Bluetooth address, so the debug app
  derives one from the `vb:` id (`companionAddress` in `scripts/virtual-board/companion.ts`). Associate
  it with `adb shell cmd companiondevice associate 0 app.vescape.dev <address>`, then
  `simulate-device-appeared <association id>` wakes the closed app as a nearby Board would.
  `bun run e2e --suite connect` covers this. Real advertising and Android's own presence scan still need a
  Board.
- **Power.** Off drops a live link (status 8), withdraws the advertisement, stops the firmware
  worker and refuses connects (status 133) until it is back on. On counts only once the firmware
  answers. A failed start leaves an existing board off or prevents a new powered board from being
  added. Power changes on one board run in order. The ride model keeps running while off. Receiving
  `COMM_SHUTDOWN` (`force = 0`, `restart = 0`) powers off a stationary board and is ignored while
  moving.

Use a fixture name from `shared/fixtures` or the `recordings` list returned by `GET /api/firmware`.

## Batteries

The Hub also hosts **Virtual Batteries**: [External Batteries](../external-batteries.md) that answer
the SSBMS protocol over a WebSocket in place of Bluetooth. With the Hub running, a debug app lists
them in **Add battery**. The driver, retries, saving and screens are the production code. Scanning,
GATT and MTU are not exercised; those need a real BMS or the ESP32 simulator in
`vescape-accessories`.

Add one with **+ new** under Batteries on the control page, or from a shell:

```bash
bun run virtual:cli battery add "SSBMS Test" --cells 20
bun run virtual:cli battery add "SSBMS Ride" --follow vb:virtual-thor301
bun run virtual:cli battery "weak 3 120; split 5"
bun run virtual:cli battery power vbat:ssbms-test off
bun run virtual:cli battery state --battery vbat:ssbms-test
```

A battery has its own cells, or follows a Virtual Board and reports that board's pack, so cells sag
as it rides. Without `--battery`, commands go to the oldest battery.

| Command                           | Effect                                                            |
| --------------------------------- | ----------------------------------------------------------------- |
| `cells <N>`, `volts <V>`          | Cell count (1–32) and the voltage of healthy cells                |
| `weak <cell> [mV]`, `weak off`    | Pull one cell below the others                                    |
| `follow <board id>`, `follow off` | Report a board's pack, or the battery's own cells                 |
| `split <bytes>`                   | Split replies into notifications of that size; 0 keeps them whole |
| `mute on\|off`, `corrupt on\|off` | Stay connected without answering, or break the CRC of every reply |
| `drop`, `range in\|out`           | Disconnect once, or stop advertising and refuse connections       |

`state` lists the latest requests. `counts.unsafe` is the number of requests that were not reads; it
must stay 0, because the app may only read from a battery. The Hub answers no such request and logs
`NOT A READ`.

## World sensors

The Hub also hosts **World sensors** on `ws /world`, independent of any single Board connection or
power state. While a debug build is connected to `/world`, the Hub drives simulated GPS fixes and
phone compass heading for idle browsing and Virtual Board sessions (real BLE Board sessions always
keep real OS GPS so fake coordinates never enter real rides). Powering off or disconnecting a
Virtual Board leaves the rider standing at the exact stop position instead of resetting GPS.
Stopping the Hub or running `world gps off` releases simulated GPS and restores the device's real
OS GPS and compass. On Android, `/world` runs inside `CoreForegroundService`, so idle browsing
needs location permission or an active session; iOS keeps the client in the app singleton.

```bash
bun run virtual:cli world                    # current GPS and compass sensor state
bun run virtual:cli world "gps weak 40"      # raise accuracy above 20 m (triggers Weak GPS)
bun run virtual:cli world "gps lost"         # stop emitting fixes (triggers GPS signal lost)
bun run virtual:cli world "gps off"          # hand GPS back to the device OS
bun run virtual:cli world "jitter 6; jump 200"
bun run virtual:cli world "pos 51.11 17.03; heading 90"
bun run virtual:cli world "heading spin 20"  # rotate compass at 20 deg/s for Compass map mode
bun run virtual:cli world "heading off"      # hand compass back to DeviceMotion
```

| Command                                    | Effect                                                               |
| ------------------------------------------ | -------------------------------------------------------------------- |
| `gps live\|weak [m]\|lost\|off`            | Switch GPS mode; `off` returns ownership to real OS GPS              |
| `accuracy <m>`, `jitter <m>`, `alt <m>`    | Configure fix accuracy, seeded Gaussian position noise, and altitude |
| `pos <lat> <lon>`, `jump <m> [deg]`        | Move world position                                                  |
| `heading follow\|<deg>\|spin [deg/s]\|off` | Simulate phone compass heading (`off` restores real `DeviceMotion`)  |
| `follow auto\|off\|<board>`                | Choose which Virtual Board drives world motion                       |
| `reset`                                    | Restore origin coordinates, healthy GPS, and compass follow          |

## Connect from the debug app

1. Start the Hub and open a debug app attached to Metro. With no override, the app uses the Metro
   bundle's host and port `7878`. The Android Emulator maps a loopback host to `10.0.2.2`. The iOS
   Simulator shares the Mac's loopback.
2. Use `--lan` if the app reaches the Mac over Wi-Fi. For a USB-connected Android phone whose
   Metro host is loopback, run `adb reverse tcp:7878 tcp:7878`.
3. If you chose a different host or port, use **Dev Settings → Virtual Hub → Save** to set the
   address. Enter an HTTP(S) base URL with a host and no credentials, query or fragment. The
   card adds `http://` to a bare `host:port`. **Use Metro default** clears the override.
4. Open **Add Board** and tap the Virtual Board on the radar. The Board Probe saves
   the discovered `vb:` Board Link on the Board. Use that Board to start a Board Session.

**Add Board** continues scanning the Hub without Bluetooth permission and can scan while another
Board is connected. A saved `vb:` Board Link also supports Auto-Connect without Bluetooth
permission. In the app's Board Switcher, selecting another Board disconnects the current one.
Connect the newly selected Board separately.

The control page's connect popover can set the override by opening an app link. Its Android list
excludes watches and flags installed release builds. Selecting a phone runs `adb reverse` and opens
the link on that phone. **Connect iOS Simulator** opens it on the booted simulator.
**Copy app link** copies the address override. Attach a fresh debug install to Metro before opening
an app link so the dev launcher does not consume it. Discovery from the Metro host works without
an app link.

### Discovery and reconnect

- The debug scanner consumes Hub advertisements alongside BLE results. Power-off, out of range,
  removal and a worker crash withdraw the Board from the scan. If the Hub socket drops, all its
  scan results disappear and discovery retries every 2 s while the scan is active.
- The Board Probe and Board Session route a `vb:` id to the Hub, while `/world` supplies simulated
  GPS and phone compass heading across connects and power-offs. A link drop enters Searching. When a powered-off or out-of-range Board becomes
  visible again, its link socket reports `found` and the app reconnects. If the socket itself
  drops, the app attempts to reopen it after 1 s, doubling the delay up to 15 s while unreachable.
- A second app opening the same Board takes over its link. Takeover (4409), removal (4404) and
  an unknown id (HTTP 404) end the old session with `VIRTUAL_BOARD_GONE`. Release builds report
  `VIRTUAL_BOARD_UNAVAILABLE` for `vb:` probes and connections.

## Hub API

The default bind address is `127.0.0.1`. With `--lan`, `/hub`, `/board` and `/api/hardware`
are accessible from the network without a token. The app link carries a per-run token for the
link parser. The server ignores it. The control API and `/ui` require a loopback peer and return
403 to other peers.

`WS /hub` is server to client JSON only; client messages are ignored. On open it sends `boards`,
then one `advertise` per visible board, and then every change:

```ts
type HubBoard = {
  id: string // "vb:<slug>"
  name: string
  rssi: number // dBm; found and advertise jitter below it by up to 8
  powered: boolean
  topology: string // "direct" | "can-bridge:<id>"
  backend: 'fixture' | 'emulated'
  firmware: string | null // "FW 6.05 · 60" after the firmware answers
  refloatVersion: string | null
}
type HubMessage =
  | { type: 'boards'; boards: HubBoard[] } // after every add, remove or power change
  | { type: 'advertise'; board: HubBoard } // board became visible: added, powered on, back in range
  | { type: 'withdraw'; id: string; reason: 'power-off' | 'crashed' | 'out-of-range' | 'removed' }
  | { type: 'batteries'; batteries: HubBattery[] } // same rules as boards
  | { type: 'advertise'; battery: HubBattery }
type HubBattery = {
  id: string // "vbat:<slug>"
  name: string
  rssi: number
  powered: boolean
  follow: string | null // Virtual Board whose pack it reports
}
```

A board is visible when it is powered, its backend is ready and it is in range. The `boards`
snapshot includes the full registry, including powered-off boards.

`WS /board?id=<vb:id>` is one board's link; without `id` it is the oldest board. An unknown id
answers 404; a `token` query parameter is ignored. One app owns a board: a new `/board` socket for
the same board closes the previous one with code 4409. Client text frames are
`hello{platform}`, `connect`, `disconnect`, `scan`, `stop-scan`; server text frames are `ready`,
`lost{status, message}` (133 refused, 8 dropped), `found{rssi}` and `fix{fix}`. Binary frames both
ways are VESC packets. Removing the board closes its sockets with code 4404.

`WS /battery?id=<vbat:id>` is one battery's connection; an unknown id answers 404. The server sends
`ready` once connected, and closes the socket without it when the battery is off, out of range or
already connected to another app. The app reports a close before `ready` as a failed connection and a
later one as a disconnect. Binary frames both ways are raw SSBMS bytes, one per notification. The
text frame `{"type":"rssi"}` is answered with `{"type":"rssi","rssi":-60}`.

| Control endpoint                                 | Input or result                                                                                                 |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `GET /api/firmware`                              | Manifest entries, cached builds and fixture recordings                                                          |
| `GET /api/boards`                                | Board registry                                                                                                  |
| `POST /api/boards`                               | JSON with optional `name`, `topology`, `powered` and `rssi`, plus `recording` or `vesc` with optional `refloat` |
| `DELETE /api/boards/:id`                         | Remove a board                                                                                                  |
| `POST /api/boards/:id/power`                     | JSON `{ "on": true }` or `{ "on": false }`                                                                      |
| `GET /api/boards/:id/state`                      | Hardware, board and ride state, settings, and overrides                                                         |
| `POST /api/boards/:id/command`                   | JSON `{ "line": "mount; ride 20" }`                                                                             |
| `GET /api/boards/:id/traffic?sinceMs=`           | Traffic since the supplied epoch time in milliseconds                                                           |
| `GET`, `POST /api/batteries`                     | Battery registry; add one with optional `name`, `follow` and `cells`                                            |
| `DELETE /api/batteries/:id`                      | Remove a battery                                                                                                |
| `/api/batteries/:id/power`, `/state`, `/command` | As for boards                                                                                                   |
| `GET /api/android-phones`                        | ADB phone list with installed Vescape package and debug status                                                  |
| `POST /api/launch/:target`                       | `android` with optional `?serial=`, or `ios`                                                                    |
| `WS /ui?id=`                                     | Control page state stream and JSON ride/control input                                                           |

`GET /api/hardware?id=` returns `deviceId`, `deviceName`, `transport`, `firmware`,
`refloatVersion`, `hasBms` and `pollIntervalMs`. Use a `vb:` id or its slug for board selectors.
Omitting the query id selects the oldest board.

## What a fixture board serves

- Identity from the chosen fixture in `shared/fixtures`, including transport (direct or CAN id),
  firmware, Refloat version, config XML and values, and poll interval.
- Motor config (MCCONF) from the fixture when it recorded one; none of the bundled fixtures did,
  so the board answers with a real Thor301 `release_6_05` blob
  (`shared/fixtures/mcconf/thor301-release_6_05.bin`, the one the decoder tests use).
- Answers to FW version, MCCONF, BMS values, config XML slices, config read and write, CAN ping,
  Refloat INFO, ALLDATA and lights.
- A ride model (`scripts/virtual-board/ride.ts`): speed, duty, currents, pack sag per cell, MOSFET
  and motor heating, pitch and roll, footpad state and run state faults, GPS fixes once a second.
  **Replay** mode plays the fixture's telemetry instead, with overrides still applied on top.

## Controls

| Input            | Keyboard | Gamepad                  |
| ---------------- | -------- | ------------------------ |
| Throttle / brake | W / S    | Triggers or left stick Y |
| Carve            | A / D    | Right or left stick X    |
| Mount / dismount | Space    | A                        |
| Lift heel        | Q / E    | LB / RB                  |
| Drop link        | L        | B                        |
| Toggle in range  |          | Y                        |
| Reset            | R        | X                        |

The page has four parts:

- **Top bar**: server and app status (click for connect and hardware details), link state and
  counters (click to tune the link), live or replay, scenarios, reset.
- **Condition rail** on the left: one-click toggles for terrain, power, heat and link faults, plus
  the config write mode. A lit button shows its condition is active, with its current value. A
  rail button sends only its own change, so conditions stack; a scenario clears all of them first.
  Each group's `tune` button opens the full set of values for that group.
- **Track** in the middle: a heading-up chase view drawn every frame in the page, so speed and
  carving read instantly even when the app redraws slowly. The page fills in motion between state
  updates, so its trail is a sketch, not the GPS track the app records. Ride and telemetry readouts
  sit over its lower corners; click a cell to make it the weak cell.
- **Console** on the right: watched metrics with sparklines, a stream of every condition change,
  state transition and wire frame, and a command prompt. Press `/` or Enter to type, Tab to
  complete, Enter to run with the highlighted suggestion, Esc to go back to riding; `;` chains
  commands and `help` lists them. A frame seen again within 5 s folds into one counting line
  (`fold off` shows every frame), and identical consecutive lines collapse into one with ×N. A
  metric's hover × unpins it; `watch default` brings back the starting set and `watch all` pins
  every metric.

The board starts in `FAULT_STARTUP`, as a real board does, so step on first. The Step on button and
the heel pads mirror the keys. Keys are ignored only while a text field or select has focus.
Dismounting at speed trips a switch fault, as a real board does.

## Faults and scenarios

Link tuning sets refused connects, handshake delay, latency and jitter, drop and corrupt
percentages, and reply fragmentation. The rail sets range, BMS presence, and how the next config
write is answered:

| Config write mode  | Board applies | App gets ack         |
| ------------------ | ------------- | -------------------- |
| `ack`              | yes           | yes                  |
| `timeout`          | no            | no                   |
| `ack-not-applied`  | no            | yes                  |
| `applied-ack-lost` | yes           | no                   |
| `drop-link`        | no            | link lost (status 8) |

Scenarios are one-click presets for these: flaky link, drop and refuse, out of range, slow handshake,
each config-write mode, overheat (heat ×25), weak cell, rough road, charging. A refused or out-of-range connect answers
GATT status 133; a dropped link answers status 8, so the app takes the same branches as with BLE.

The Charger toggle plugs in a charger at 4 A; power tuning sets other currents (0 A = unplugged).
While plugged, the BMS reports charger voltage on the charge port, which is what the app reads as
charging; current flows into the pack, SoC and voltage climb, and the current tapers over the last
10% of SoC.

Cool down drops controller and motor temperature to ambient without touching anything else. Heating
is tuned so ten minutes of hard stop-and-go riding stays below alert temperatures; use Overheat or
the heat multiplier to reach them.

Cobbles and terrain tuning move the IMU. Bumps add smooth random pitch and roll that reach full size
at 3 m/s and vanish at a standstill; IMU noise adds jitter on every sample. Both go into pitch,
balance pitch and roll, never into the ride's own fault logic. Fixed pitch and roll overrides
replace the values instead and can trip pitch or roll faults.

## Drive it from a shell

`bun run virtual:cli` drives a running server without the page, so an agent can set up a condition,
act in the app, and check what the board saw. Board commands are the console's
(`scripts/virtual-board/commands.ts` is shared); a line runs on the server through
`POST /api/boards/:id/command`. `--board <id>` picks the board for `state`, commands, `wait` and
`traffic`; the default is the oldest.

```bash
bun run virtual:cli help                  # every command and scenario
bun run virtual:cli state                 # compact JSON: link, app, run state, feet, speed, power, changed faults
bun run virtual:cli "mount; ride 20"      # console commands, ; chains them
bun run virtual:cli flaky-link            # scenarios by bare name
bun run virtual:cli wait link=linked app!=none --timeout 20s
bun run virtual:cli wait state=RUNNING "speedKmh>=19"
bun run virtual:cli traffic --since 10s   # frame counts, plus every rare, noted or LINK frame
bun run virtual:cli launch android        # adb reverse and open the app link
bun run virtual:cli list                  # id, power, topology, backend, firmware, name
bun run virtual:cli add Old --vesc 6.02 --refloat 1.2.3 --topology can-bridge
bun run virtual:cli add --recording replay-thor301
bun run virtual:cli power vb:old off
bun run virtual:cli power vb:old on
bun run virtual:cli --board vb:old "mount; ride 10"
bun run virtual:cli rm vb:old
bun run virtual:cli fw-list               # catalog and cached build commits from the running Hub
```

`--port` or `--url` (or `VIRTUAL_BOARD_URL`) picks the server. The default is `127.0.0.1:7878`.
`launch android` opens the Hub address override on every eligible ADB phone. Use the web
popover to target one phone.
A command line exits 1 when any command fails; `wait` exits 1 on timeout and prints the last state.
Fields `wait` can test are the keys `state` prints, dotted for nested ones (`counts.rx`,
`faults.dropPercent`), plus every fault and override even at its default; numbers compare with
`= != > >= < <=`, text with `=` and `!=`, and an unset number (`cruiseKmh` with no cruise) only
matches `!=`.

`ride N` cruises on the server, so it keeps holding speed with no page open; throttle from the page
(W/S or a gamepad) or stepping off takes it back. The page sends only the inputs it changes, so a shell `mount` or
`lift left` stays until someone presses a key that changes the same input.

A typical reconnect check:

```bash
bun run virtual:cli reset && bun run virtual:cli wait link=linked
bun run virtual:cli drop-and-refuse
bun run virtual:cli wait link=linked --timeout 30s && bun run virtual:cli traffic --since 30s
```

## Firmware emulator

The emulator runs VESC and Refloat C on macOS or Linux using `clang`. The shim answers
`FW_VERSION`, `GET_MCCONF`, `GET_VALUES_SETUP(_SELECTIVE)` and custom config commands. It passes
`CUSTOM_APP_DATA` to Refloat for INFO, ALLDATA, lights, `REMOTE` and `RC_MOVE`.

- **Build cache.** `builder.ts` keeps a shallow bare clone per upstream under
  `.cache/virtual-fw/upstream/` and builds `libvfw.{dylib,so}` and `libpkg.{dylib,so}` under
  `.cache/virtual-fw/build/`. Build keys include the platform, architecture, upstream commit, shim
  and generator sources, and clang version. Cached branch refs are reused. The builder's
  `refresh: true` option fetches a moved ref.
- **Worker lifecycle.** Each emulated Board gets its own Bun subprocess, so its C globals stay
  isolated. An unimplemented `VESC_IF` call aborts that worker with the slot name in stderr. Calls
  time out after 10 s by default. A crash or timeout withdraws that Board and drops its link.
  Power it back on to restart the worker. A Board can have up to 32 firmware requests in flight.
  The Hub drops excess requests and records `firmware busy` in traffic.
- **Config writes.** The Hub records `accepted`, `rejected` or `truncated` in traffic and board
  status. The wire ACK `[95]` also comes back for a bad signature. Verify the config by reading
  it back. The shim guards against truncated writes before Refloat reads the payload.

### Add a firmware or package entry

Edit [`scripts/virtual-board/firmware/manifest.ts`](../../scripts/virtual-board/firmware/manifest.ts).

1. For a stock VESC branch named `release_X_YY`, add `stockFirmware('X.YY')` to `FIRMWARE`.
   For a stock Refloat tag named `vX.Y.Z`, add `stockRefloat('X.Y.Z')` to `PACKAGES`.
2. For a public vendor fork, define an `UpstreamRepo` with a unique cache id and the fork's Git
   URL. Add an entry to `FIRMWARE` or `PACKAGES` with a unique selector `id`, its `vendor`, the
   repo, and one `ref` field (`branch`, `tag` or `commit`). Pin a commit for reproducible builds.
   The fork must have the source layout and APIs expected by the builder. See
   [MCCONF](../mcconf.md) if the firmware adds a signature that the app cannot decode yet.
3. Check the new selectors with `bun run virtual --fw-list`. Use the entry ids with `--vesc` and
   `--refloat`, then run `bun run test:fw-protocol` to check every combination.

### Firmware protocol tests

`bun run test:fw-protocol` compiles the C firmware for the host (macOS for `ios` or both; macOS or
Linux for `android`). Pass `ios` or `android` to run one platform. The Kotlin lane requires a
generated `android/` directory. Run `bun x expo prebuild --platform android --no-install` to
generate it.

The runner starts one local Virtual Hub on an ephemeral port. The
[Swift tests](../../modules/vescape-core/ios/protocol/FirmwareProtocolTests.swift) and
[Kotlin tests](../../modules/vescape-core/android/src/test/java/expo/modules/vescapecore/protocol/FirmwareProtocolTest.kt)
use Vescape's native codecs over the live Board WebSocket with 64-byte fragments. Each suite checks
FW_VERSION and Refloat INFO v1/v2, the MCCONF signature and layout, ALLDATA mode 3 at 2.5° pitch,
chunked zlib config XML and schema parsing, and config write readback and bad-signature rejection.

The summary shows each platform's result and timing for each pair. The current manifest covers
VESC 6.02, 6.05, 6.06, 7.00 and 8.00 × Refloat 1.2.3, 1.2.4, 1.3.1 and 1.3.2. VESC 8.00
has no release branch yet, so the manifest pins it to a `vedderb/bldc` master commit (FW 8.00 test
1). Boards created without a Refloat version get the latest stable package, 1.3.2. The builder
fills the version template the way Refloat's `src/Makefile` does, so a stable release repeats its
patch as the INFO v2 suffix (1.3.1 reports `Refloat 1.3.1-1`, 1.2.3 reports `Refloat 1.2.3-3`) as
it does on real boards; the app compares the normalized base version and hides that suffix in the
UI. VESC 8.00 only
acks a `COMM_SET_CUSTOM_CONFIG` write that the package accepted (bldc `3c60a600`), so the suites
expect no reply to the bad-signature write on 8.00 and later. The first run can fetch and compile
upstream firmware. SwiftPM builds the portable codecs for the macOS host, and Gradle runs the
Kotlin suite on the JVM. Each pair has a 15 s test deadline. Each native test command
has a 15 min timeout, configurable in milliseconds with `FW_PROTOCOL_TEST_TIMEOUT_MS`.
Starting the Hub and setting up each pair, including a cold firmware build, have a separate 5 min
timeout, configurable in milliseconds with `VIRTUAL_HUB_SETUP_TIMEOUT_MS`. A setup timeout stops the
run: the Hub shuts down, which kills any in-flight `git fetch` or `clang` process group, and the
runner waits for the firmware build to release its repo lock and delete its temporary directory
before it exits. Ctrl-C or SIGTERM during setup does the same. During the native test command it
interrupts the command's process group, then removes the Hub boards, stops the Hub and deletes the
result files; a second signal exits at once. Gradle runs with `--no-daemon`, so it never reuses or
leaves a shared daemon. To honour `org.gradle.jvmargs` it still forks a single-use daemon in its own
process group, and the test JVM runs in that group. While the command runs, the runner records every
process group it starts. Once the command exits, the runner gives those groups 10 s to finish, kills
whatever is left, and waits until they are empty before it touches the Hub or the scratch directory.
The native suites skip these cases during regular unit test runs.

`bun test scripts/virtual-board` runs the regular framing, Hub, fault and ride-model tests with
fixtures and fake workers. For the lower-level real firmware worker and isolation tests, run
`VIRTUAL_FW=1 bun test scripts/virtual-board/firmware/worker.test.ts`.

### Core integration tests

`bun run test:core-integration` runs the native core end to end against a live Virtual Hub. There
is no JS, no UI and no simulator. It has the same host needs as the firmware protocol tests.
`bun run test:core-integration ios` or `… android` runs one platform.

The runner starts one local Virtual Hub on an ephemeral port. For each emulated board, VESC 6.05 ×
Refloat 1.2.3 and 1.3.1 plus the prerelease VESC 8.00 × Refloat 1.3.2, it adds a spare
board. It then runs the
[Swift suite](../../modules/vescape-core/ios/integration/CoreIntegrationTests.swift) and the
[Kotlin suite](../../modules/vescape-core/android/src/test/java/expo/modules/vescapecore/integration/CoreIntegrationTest.kt)
once each, together with the device-free core peers,
[`CoreSessionHubTests.swift`](../../modules/vescape-core/core/swift/integration/CoreSessionHubTests.swift)
and
[`CoreSessionHubTest.kt`](../../modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/integration/CoreSessionHubTest.kt).
The core peers link only `VescapeCore` and run the `session` scenario on the plain Swift and JVM
targets, without Robolectric, Expo or a phone host. The phone suites drive the production session
controller, Board Probe, config store, recording, persistence, fault, alert and Board Warning code. They steer the board through the
[Hub API](#hub-api) and wait on native events against monotonic deadlines instead of fixed sleeps.
Every scenario pairs its board through the Board Probe, as the app does. The saved Board Link then
matches what the board reports, and the session reaches a trusted link before it reads or writes
config.

| Scenario    | Checks                                                                                                                                                                                                                                                          |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `session`   | VescapeCore alone: Board Probe resolves the board, `BoardSessionEngine` connects, polls, decodes the first telemetry frame and trusts the link                                                                                                                  |
| `discovery` | Virtual Hub scan finds the board; Board Probe reads firmware, Refloat info and MCCONF; power-off loses it                                                                                                                                                       |
| `link`      | Board Probe then finalize with auto-recording on: the link session never records, reads board and motor config, saves the Board Link and arms one connect, and the Board saved with alerts afterwards is listed; cancel mid-config fails with `PROBE_CANCELLED` |
| `lifecycle` | reconnect after a dropped link and a power cycle; switching boards, 4409 takeover and 4404 removal end cleanly                                                                                                                                                  |
| `telemetry` | speed, duty, pitch, voltage, peaks, trip distance, and a Refloat fault opening and clearing                                                                                                                                                                     |
| `config`    | config read, write and read-back, stale schema, unapplied write, bad signature, external change notice, revert                                                                                                                                                  |
| `recording` | auto-recording persists one ride with stats and telemetry chunks                                                                                                                                                                                                |
| `alerts`    | a speed alert fires, re-arms and fires again; a cell spread Board Warning fires and clears after a healthy session                                                                                                                                              |
| `move`      | Board Move sends `RC_MOVE` to Refloat 1.2.x and `REMOTE` to 1.3.x, never the other; Board Move takes the remote input from Remote Tilt, which eases back to centre                                                                                              |

Like the firmware protocol tests, the Swift suite runs headless on the macOS host with `swift test`.
The whole core compiles for macOS. Code that only exists on iOS sits behind `#if os(iOS)`: UIKit,
`AVAudioSession`, ActivityKit Live Activities, WatchConnectivity and Sign in with Apple. On macOS it
has no-op stand-ins, and the app is always treated as in the foreground. The runner points
`CFFIXED_USER_HOME` at a scratch directory, so the core's database lives there and is deleted with
it. The suite refuses to run without it, and fails unless the resolved database path is inside it.
The Virtual Hub URL override and the session resume marker go to a fresh `UserDefaults` suite for
each run, which is deleted when the suite ends, so an interrupted or concurrent run cannot leave a
stale Hub URL or resume marker behind.
Android runs under Robolectric with real Room SQLite in a fresh sandbox, and
destroys each scenario's service. Gradle extracts the bundled SQLite native library for the host
JVM only when `VESCAPE_CORE_INTEGRATION_CASES` is set; otherwise it excludes the integration
package, so regular unit test runs never start its Robolectric sandbox. The whole run has a 30 min
timeout per platform, configurable in milliseconds with `CORE_INTEGRATION_TEST_TIMEOUT_MS`. Hub
setup and cancellation work as in the firmware protocol tests. Each suite writes one result file per
scenario. The summary shows each platform's result and timing for every board and scenario.

The firmware protocol tests check codecs across the firmware matrix. These tests check what the
core does with a board, on two board versions. The Maestro `bun run e2e` flows check the app UI.
