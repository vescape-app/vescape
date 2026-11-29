# Virtual Board

A **Virtual Board** (see `GLOSSARY.md`) is a board double served from the Mac. The app talks to it
over a WebSocket instead of BLE, so a debug build can ride, lose its link, reconnect and write config
with no board nearby. Debug Recording replay (`dev/replay`, **Simulated Board**) is a separate tool
and is unchanged.

## Run it

```bash
bun run board:sim                      # 127.0.0.1:7878, replay-thor301 identity
bun run board:sim --recording <name>   # identity, config and telemetry shape from another fixture
bun run board:sim --lan                # bind 0.0.0.0 for a phone on Wi-Fi
```

Open the printed control page. **Connect Android (adb)** runs `adb reverse` and opens the app link
on every connected phone (watches are skipped). **Connect iOS Simulator** runs `simctl openurl`.
**Copy app link** gives the `vescape://dev/virtual-board?url=…&token=…` link for any other device.

The app must be a debug build already attached to Metro. A fresh install opens the dev launcher,
which swallows the link; attach to Metro first, then send the link again. The link replaces the
selected **Board**'s session; pick the Board first.

Each server run mints a token. `/board` and `/api/hardware` reject other tokens. Without `--lan`
the server listens on loopback only.

## What it serves

- Identity from the chosen fixture in `modules/vescape-core/android/src/main/assets/fixtures`:
  transport (direct or CAN id), firmware, Refloat version, config XML and values, poll interval.
  The app's session takes these, not the Board row, like a replay.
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

## Native shape

- Android: `virtualboard/VirtualBoardLink.kt` in `main` holds the contract. The OkHttp client sits in
  the `debug` source set and the `release` stub returns null, so release builds hold no client.
- iOS: `virtualboard/RemoteVirtualBoard.swift` is wrapped in `#if DEBUG`.
- Both are chosen ahead of BLE in `BoardSessionController` the same way a Simulated Board is. They
  own position (phone GPS demand drops) and never fall back to BLE.
- Losing the WebSocket while linked counts as a link loss (status 8), and the client reopens the
  socket every second.

## Tests

`bun test scripts/virtual-board` covers frame reassembly, link refusal and range, CAN-wrapped
telemetry, each config-write mode, and the ride model's heat, switch-fault, cell-sag, reset and IMU bump behavior.
