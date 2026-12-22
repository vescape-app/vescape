# External Batteries

Read-only cell voltages from a battery whose BMS has its own Bluetooth connection. The controller
cannot see such a BMS, so the Board Probe reports no smart BMS and Vescape connects to the battery
directly. SSBMS is the first supported type.

> **Validated on Android only.** One 32-cell SSBMS has been read on Android, alongside a connected
> Board. iOS has not been connected to a physical SSBMS, and neither have other cell counts.

An External Battery is not an Accessory: it has no manifest, capabilities, or bindings, and the app
sends it nothing except read requests. It also never feeds controller telemetry, Board Warnings, ride
recording, or the Live BMS Series.

## Saved batteries

A saved battery has a generated UUID, a name, a BMS type, and an optional Board. Several batteries
can point to one Board; each keeps its own connection and readings, and the app never merges or sums
them with each other or with the controller's BMS. The rider chooses the Board. It is never inferred
from proximity or voltage.

| `app_settings` key             | Value                      | Synced |
| ------------------------------ | -------------------------- | ------ |
| `externalBattery.<uuid>`       | `{ name, type, boardId? }` | Yes    |
| `externalBatteryDevice.<uuid>` | This phone's Bluetooth ID  | No     |

The Bluetooth ID stays local because iOS and Android identify the same device differently. On
another phone the battery appears as "Not set up on this phone" until the rider finds it once. When
the rider adds a battery while such entries exist, the app asks whether it is one of them, so one
pack does not become two entries.

- Deleting a battery deletes it on every synced phone.
- A `boardId` whose Board no longer exists reads as standalone. The stored value is not rewritten.
- A type this app version does not know is kept and shown as unsupported.

Both platforms go through `ExternalBatteryStore`. These keys are not exposed as general settings.

## When it connects

A saved battery is connected while either is true:

- a screen that shows it is open and the app is visible
- its Board is connected, including with the screen locked

Nothing else starts a connection, so charging with the Board off needs the battery's screen open.

One Bluetooth device has one owner: a battery never connects to, or is offered for, the device a
Board Link uses. While setting up a new battery, the app holds a temporary connection and allows
saving only after a valid cell reading. Saving hands that connection over without reconnecting.
Leaving the app pauses that connection, and returning resumes it.

One 20 s timeout covers the whole setup, from connecting to the first reading. Three missed replies
in a row count as a lost connection.

After a refused or dropped connection the next five tries are 1 s apart, and the battery keeps
showing "Connecting…". After that, and at once when the battery does not answer or Bluetooth is off,
the screen shows the problem and the wait starts at 5 s and doubles up to 60 s. While its Board is
connected the battery is probably nearby, so after a refused or dropped connection the next six
waits stay at 10 s at most, then the normal waits resume; a battery that never answers keeps the
longer waits, because each such try occupies Bluetooth for 20 s. A reading, opening the battery's screen, or its Board connecting starts over with
quick retries. When neither condition above holds, pending retries are cancelled. The last reading
stays visible after a disconnect, marked as old.

The signal strength shown with live readings is measured by the phone with every read request. It
costs no radio traffic and is not saved.

## Code structure

| Part                               | Where                           | Responsibility                                                                                            |
| ---------------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `BmsDriver`, `BmsReader`           | core `battery/`                 | Everything specific to one BMS type: name hints, GATT profile, read requests, reply decoding, poll timing |
| `ExternalBatteryLink`              | core `battery/`                 | Timeouts, polling, and retries for one connection, for any driver                                         |
| `ExternalBatterySession`           | core `battery/`                 | Which saved batteries should be connected, and device ownership                                           |
| Scanner, GATT, store, session host | `externalbattery/` per platform | Bluetooth, storage, and the JS bridge                                                                     |
| `src/modules/battery/`             | JS                              | Store mirror and battery-only components                                                                  |
| `src/screens/externalBatteries/`   | JS                              | Screens that combine batteries with Boards                                                                |

The Board Session only reports its Bluetooth device and connected Board. Nothing outside a driver may
branch on the BMS type.

### Event log

Every step is written as an `external_battery_*` Diagnostic Event: devices seen while scanning
(including ignored ones, without their address), GATT status codes, MTU and discovered services,
requests and replies in hex, missed replies, failures, signal strength, and saves. Raw frames stop after 60 per
connection and resume when a reply goes missing, so a long ride does not fill the log. Connection
events also say whether the app was visible and the battery's Board connected, which tells a dropped
connection from one the app ended. Riders send the log from the battery's screen, or from Settings →
Diagnostics → Event log → Share.

### Adding a BMS type

Add a driver in Swift and Kotlin, register it in `BmsDrivers`, and add a shared protocol fixture. The
type ID is saved and synced, so it must never change. A driver may only send requests that read; cover
its request builder with a test that proves it.

### Testing without a battery

The Virtual Hub serves [Virtual Batteries](./agents/virtual-board.md#batteries) to debug builds on
both platforms, with weak cells, split or corrupt replies, and lost connections on demand. They
replace `ExternalBatteryTransport`, so everything above the Bluetooth layer runs unchanged.

## SSBMS protocol

| GATT role              | UUID                                   |
| ---------------------- | -------------------------------------- |
| Service                | `00002760-08c2-11e1-9073-0e8ac72e1001` |
| Write without response | `00002760-08c2-11e1-9073-0e8ac72e0001` |
| Notify                 | `00002760-08c2-11e1-9073-0e8ac72e0002` |

The scan has no service filter because the battery does not advertise its service. `SSBMS` in the
name, in any case, makes a device a candidate; a valid reply confirms it.

A request is `16 03`, a big-endian 16-bit register, a big-endian 16-bit count, and a CRC-16
(polynomial `0x1021`, initial value zero, no reflection or final XOR, low byte first). A reply is
`16 03`, the register, one payload-length byte, the payload, and the same CRC.

| Read          | Register | Count           | Payload                        |
| ------------- | -------- | --------------- | ------------------------------ |
| Cell count    | `0x0200` | 1               | Number of cells, 1–32          |
| Cell voltages | `0x0020` | Number of cells | Big-endian millivolts per cell |

Replies can arrive split across notifications, so the reader joins chunks and checks the header and
CRC before accepting a frame. Android requests an MTU of 185 to keep replies whole; iOS negotiates its
own. Frames are pinned for both platforms in
[`ssbms-protocol-contract.json`](../modules/vescape-core/shared/ssbms-protocol-contract.json).

The protocol also has writes that change protection and balancing settings. Vescape sends only
function `03` reads.
