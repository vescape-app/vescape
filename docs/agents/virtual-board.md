# Virtual Board

A **Virtual Board** (see `GLOSSARY.md`) is a board double served from the Mac. The app talks to it
over a WebSocket instead of BLE, so a debug build can ride, lose its link, reconnect and write config
with no board nearby. Debug Recording replay (`dev/replay`, **Simulated Board**) is a separate tool
and is unchanged.

## Run it

```bash
bun run virtual                              # 127.0.0.1:7878, one fixture board (replay-thor301)
bun run virtual --recording <name>           # first board from another fixture
bun run virtual --vesc 6.05 --refloat 1.3.1  # first board runs real firmware (see Firmware emulator)
bun run virtual --topology can-bridge:98     # first board's topology
bun run virtual --fw-list                    # print manifest pairs and cached builds, then exit
bun run virtual --lan                        # bind 0.0.0.0 for a phone on Wi-Fi
```

Open the printed control page. The connect popover lists every adb phone (watches are skipped) with
its installed Vescape app and flags builds that are not debuggable; clicking a phone runs
`adb reverse` and opens the app link on that phone only. `virtual:cli launch android` still opens it
on every phone. **Connect iOS Simulator** runs `simctl openurl`.
**Copy app link** gives the `vescape://dev/virtual-board?url=…&token=…` link for any other device.

The app must be a debug build already attached to Metro. A fresh install opens the dev launcher,
which swallows the link; attach to Metro first, then send the link again. The link only sets the
Hub address override (as **Dev Settings → Virtual Hub** does); the boards then show up in the
board scan as `vb:<slug>` next to real BLE boards.

With no override, the app looks for the Hub at `http://<metro-host>:7878`, the host of the Metro
bundle it was loaded from. On an Android emulator a loopback Metro host maps to `10.0.2.2`. A
physical phone on `localhost` Metro needs `adb reverse tcp:7878 tcp:7878` (the control page's
connect button runs it); a phone on Wi-Fi needs `--lan`. An unreachable Hub is silent: the scan
shows BLE boards only and retries every 2 s.

The override must be an `http://` or `https://` base address with a host and no query, fragment
or credentials; a bare `host:port` gets `http://`. Dev Settings and the native setter both refuse
anything else (`INVALID_VIRTUAL_HUB_URL`).

In a debug build, Add Board scans for Hub boards even when Bluetooth permission is denied, and a
`vb:` Board Session can start without Bluetooth permission, including at launch via Auto-Connect.
The debug manifest adds `CHANGE_NETWORK_STATE`, which Android 14+ accepts for the `connectedDevice`
foreground service type. In debug builds, Add Board can also scan while another Board is connected.

Without `--lan` the server listens on loopback only. With `--lan`, the app endpoints (`/hub`,
`/board`, `/api/hardware`) answer any peer with no token, so a debug build on a phone can reach
`<mac>:7878` directly. The control page's data (`/ui`), the control API and the adb/Simulator
launch endpoints answer loopback peers only (403 otherwise). The app link still carries a per-run
`token` because the app's link parser requires one; the server ignores it.

## Boards

One server is a **Virtual Hub**: it hosts any number of boards, each with its own id (`vb:<slug>`
from its name), name, RSSI, power, topology, ride model and backend. The page's left rail lists
them; `+ New board` adds one, the power button switches one off and on, × removes it. The rest of
the page drives the selected board, kept in the URL hash.

- **Backend.** A fixture board answers from a recorded fixture, as below. An emulated board
  (`--vesc`, or the page's emulated source) runs one (VESC, Refloat) pair from the firmware
  emulator in its own worker process, fed by the ride model every tick. Firmware, Refloat and
  config answers are the firmware's own; a config write's `accepted`/`rejected`/`truncated`
  verdict shows in the traffic stream and the board's status. A crashed worker loses that board's
  link (status 8, or 133 mid-handshake), marks it crashed and withdraws it; other boards keep
  running. Powering it on again restarts it. A board is added only once its firmware answers, so a
  build or start failure adds nothing. Each board keeps at most 32 firmware requests in flight;
  frames past that are dropped with a `firmware busy` note. Replay mode needs a fixture board.
- **Topology.** `direct` answers unwrapped commands and has no CAN bus: a `FORWARD_CAN` goes
  unanswered. `can-bridge[:<id>]` (default CAN id 98) puts a bridge in front: it answers an
  unwrapped `PING_CAN` with the controller's id and ignores other unwrapped commands; only
  `FORWARD_CAN` to that id reaches the controller. Fixture boards default to the fixture's
  transport, emulated boards to `direct`.
- **Power.** Off drops a live link (status 8), withdraws the advertisement, stops the firmware
  worker and refuses connects (status 133) until it is back on. On counts only once the firmware
  answers; a failed start leaves the board off. Power changes on one board run in order. The ride
  model keeps running while off.

Recordings are fixture names from `shared/fixtures` (`--fw-list`, `GET /api/firmware`); paths are
refused.

The app discovers every powered board through `/hub` and connects to one through `/board?id=`.

### Hub contract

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
  firmware: string // "FW 6.05 · 60"
  refloatVersion: string | null
}
type HubMessage =
  | { type: 'boards'; boards: HubBoard[] } // after every add, remove or power change
  | { type: 'advertise'; board: HubBoard } // board became visible: added, powered on, back in range
  | { type: 'withdraw'; id: string; reason: 'power-off' | 'crashed' | 'out-of-range' | 'removed' }
```

A board is visible when it is powered, its firmware is running and it is in range.

`WS /board?id=<vb:id>` is one board's link; without `id` it is the oldest board. An unknown id
answers 404; a `token` query parameter is ignored. One app owns a board: a new `/board` socket for
the same board closes the previous one with code 4409. Client text frames are
`hello{platform}`, `connect`, `disconnect`, `scan`, `stop-scan`; server text frames are `ready`,
`lost{status, message}` (133 refused, 8 dropped), `found{rssi}` and `fix{fix}`. Binary frames both
ways are VESC packets. Removing the board closes its sockets with code 4404.

`GET /api/hardware?id=` returns that board's `deviceId` (its `vb:` id), `deviceName`,
`transport`, `firmware`, `refloatVersion`, `hasBms` and `pollIntervalMs`.

Control API: `GET /api/firmware` (manifest, cached builds, fixture recordings), `GET`/`POST
/api/boards`, `DELETE /api/boards/:id`, `POST /api/boards/:id/power {on}`, `GET
/api/boards/:id/state`, `POST /api/boards/:id/command {line}`, `GET
/api/boards/:id/traffic?sinceMs=`. `:id` takes the `vb:` id or its slug.

## What a fixture board serves

- Identity from the chosen fixture in `shared/fixtures`: transport (direct or CAN id), firmware,
  Refloat version, config XML and values, poll interval. The Board Probe reads the virtual board
  over the Hub connection. The app saves the result as a Board Link on the Board row and uses that
  link to start a `vb:` session.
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
bun run virtual:cli --board vb:old "mount; ride 10"
bun run virtual:cli rm vb:old
bun run virtual:cli fw-list               # same as virtual --fw-list
```

`--port` or `--url` (or `VIRTUAL_BOARD_URL`) picks the server; the default is `127.0.0.1:7878`.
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

## Native shape

- Android: `virtualboard/VirtualBoardLink.kt` in `main` holds the contract. The OkHttp client sits in
  the `debug` source set and the `release` stub returns null, so release builds hold no client.
- iOS: `virtualboard/RemoteVirtualBoard.swift` is wrapped in `#if DEBUG`.
- `virtualboard/VirtualHub.{kt,swift}` (debug only) holds the Hub address store and the `/hub`
  scan client. A scan runs it next to the BLE scan and emits each advertised board as an ordinary
  `onDevice` with the Nordic UART service UUID; it keeps scanning when BLE is unavailable or not
  permitted. A board that is withdrawn, powered off or missing from a `boards` snapshot, and every
  board when the Hub drops, is emitted as `onDeviceLost { id }` and leaves the scan list.
- A `vb:` device id routes the Board Session and the Board Probe to `/board?id=<id>` instead of
  BLE. Both own position (phone GPS demand drops) and never fall back to BLE. A Debug Recording
  replay always plays the recording, even when its Board Link is a `vb:` id. A release build fails
  `vb:` connects and probes with `VIRTUAL_BOARD_UNAVAILABLE` on both platforms.
- Losing the WebSocket while linked counts as a link loss (status 8), so the session shows
  Searching. The client reopens the socket after 1 s, doubling up to 15 s while the Hub stays
  unreachable. A powered-off board leaves the session Searching until the Hub reports it `found`.
- Close code 4409 (another app took the board), close code 4404 (board removed) and an HTTP 404
  on connect (unknown id) end the session with `VIRTUAL_BOARD_GONE` and an error instead of
  reconnecting.
- Board Switcher only disconnects the current Board and selects the next one, for BLE and `vb:`
  Boards alike; the rider connects the new Board.

## Tests

`bun test scripts/virtual-board` covers frame reassembly, link refusal and range, CAN-wrapped
telemetry, topology, power, each config-write mode, and the ride model's heat, switch-fault,
cell-sag, reset and IMU bump behavior. `hub.test.ts` covers the board registry, `/hub` events,
`/board?id=` routing and the emulated backend against a fake worker: ride inputs, config write
verdicts, a crash that drops one board only, failed and cancelled starts, the pending-request
limit, app replacement and recording-name checks. `VIRTUAL_FW=1` adds a hub with real 6.02 × 1.2.3
and 6.05 × 1.3.1 boards side by side.

## Firmware emulator

`scripts/virtual-board/firmware/` runs real `vedderb/bldc` and `lukash/refloat` C on the Mac, so a
board answers with the bytes a given firmware and Refloat release would send. Emulated boards
(see Boards) run on it.

- `manifest.ts` lists the firmware branches (`6.02`, `6.05`, `6.06`, `7.00`) and Refloat tags
  (`1.2.3`, `1.3.1`). A public vendor fork is one more entry with its own `UpstreamRepo`.
- `builder.ts` keeps one shallow bare clone per upstream in `.cache/virtual-fw/upstream/`, exports
  each commit with `git archive`, and compiles `libvfw.dylib` (bldc config code plus the `shim/`
  `VESC_IF`) and `libpkg.dylib` (the package) into `.cache/virtual-fw/build/`. Each output is keyed
  by the target arch, the upstream commit, the shim and generator sources, and the clang version; a
  cache hit skips the build. Branch refs fetch once; pass `refresh: true` to follow a moved branch.
  A `<repo>.git.lock` directory serializes clone and fetch across processes, and a changed upstream
  URL in the manifest re-points `origin` and refetches. macOS only.
- `worker.ts` runs each pair in its own Bun subprocess and talks to it over IPC. A package calling
  a `VESC_IF` slot the shim does not implement aborts with `unimplemented VESC_IF-><name>`; that
  kills the worker, rejects its pending calls with `FirmwareCrashedError`, and leaves the host
  running. A worker that does not start or answer a call within its timeout (10 s by default) is
  killed the same way, with `exit.reason` `timeout`. Separate processes also keep two boards on the
  same firmware from sharing C globals.
- The shim answers `FW_VERSION`, `GET_MCCONF`, `GET_VALUES_SETUP(_SELECTIVE)` and the custom
  config commands itself and hands `CUSTOM_APP_DATA` to the package, which answers INFO, ALLDATA
  (including fault mode `69` while the `fault` input is set), lights, `REMOTE` and `RC_MOVE` with
  its own code. Unknown ids, such as the legacy lights id on Refloat 1.2+, get no reply, as on a
  board. bldc acks every `SET_CUSTOM_CONFIG` with `[95]`, even one `confparser` rejects for a bad
  signature, so the wire cannot tell. `request()` also returns `configWrite`: `accepted`,
  `rejected`, or `truncated` when the payload is shorter than the package config (the shim drops
  it before the package reads past the end). `FW_VERSION` on 6.05+ carries the hw CRC that
  firmware computes over the package config XML; 6.02 has no such field.

`VIRTUAL_FW=1 bun test scripts/virtual-board/firmware` builds every manifest pair and checks each
against these commands, plus the crash and state isolation. The first run clones and builds (about
15 s); without `VIRTUAL_FW=1` the suite skips, so the hook and CI never touch the network.
