# VescapeCore is device-free, and hosts plug in through ports

Board logic (VESC/Refloat protocol, Board Probe, Board Session, Live State decoding, and later config, Ride Recording rules, alerts and Board Warnings) used to share one native module with phone-only frameworks: `UIKit`, `ActivityKit`, `WatchConnectivity`, GRDB and `UserDefaults` on iOS; `CoreForegroundService`, `Context`, Room and Wear DataLayer on Android. Headless tests needed `#if os(iOS)` guards and Robolectric, and a standalone watch app could not link the logic at all.

Each native stack is therefore split into two modules, still kept as separate `@parity` implementations rather than cross-platform shared code:

- **`VescapeCore`**: the Swift target and pod in `modules/vescape-core/core/swift/`, and the plain `kotlin("jvm")` Gradle module `:vescape-core-jvm` (package `app.vescape.core`) in `modules/vescape-core/core/kotlin/`. It owns board logic and must not import phone frameworks, persistence engines, Expo, Sentry, or any `android.*` API. It builds for macOS, iOS and watchOS, and on a plain JVM.
- **`VescapeNative`**: the phone host. This is the `VescapeNative` pod in `modules/vescape-core/ios/` and the Expo Android library `:vescape-core` (package `expo.modules.vescapecore`). It owns BLE, app lifecycle, foreground service, notifications, Live Activity, Watch Mirror, Room/GRDB storage, preferences and the Expo bridge. The JS bridge keeps the registration name `VescapeCore`.

Dependencies run only from `VescapeNative` to `VescapeCore`. Expo autolinking declares both halves: two `ios.podspecPath` entries, and an extra `android.projects` entry.

## Ports and events

The core gets a **port** (an interface it defines and the host implements) only for something it has to _ask_ the host for: board byte transport, scheduler and clock, and diagnostics (`DiagnosticsSink`). Board Link and session-resume storage are not ports, because the core never reads storage mid-session: the host reads the saved Board Link once and passes its facts in the session spec, and session resume serves CoreBluetooth state restoration (ADR 0034), which has no Android counterpart. Anything the host does _in response_ to the core is a subscription to core events instead: foreground service, background tasks, Live Activity, notifications, Watch Mirror. The core never knows about app lifecycle. Storage ports are domain operations (for example "save this ride batch"), not key/value access.

Core output is one plain listener interface per platform, mirrored 1:1 with `@parity`; Combine and Flow are not used for it. Core code is confined to the main thread (`@MainActor` in Swift, `@MainThread` in Kotlin) and schedules timers only through the injected scheduler.

The byte transport port is `SessionTransport` (connect, disconnect, close, tagged payload writes, Remote Input writes) with `SessionTransportListener` (connected, subscribing, ready, disconnected with an optional GATT status and message, failure, inbound bytes). The GATT clients, Virtual Board links and the replay `SimulatedBoard` implement it. BLE discovery scanning, CoreBluetooth state restoration and reconnect scanning are not part of it: they stay host protocols (`BleScanListener` and `ReconnectScanning` on iOS, `ReconnectBlePort` on Android). Transports deliver listener callbacks on the core thread, and hosts call into core objects only from it: the Android GATT client posts its binder-thread callbacks to its handler before delivering them.

Today the split holds the VESC/Refloat protocol and Refloat config framing, Board Transport, telemetry models, the `Scheduler` port with its dispatch and test implementations, Board Session identity and Link Integrity, the `SessionTransport` port, Board Probe (`BoardTransportDetector`), the polling loop, transport detection, Board Phase, the reconnect and handshake timing policies, and `BoardSessionEngine`. The engine owns the Board Session and its Board Phase from connect through the handshake and first telemetry to **Telemetry Stale**, the connect, board-ready and stale-telemetry timeouts, payload routing, telemetry decoding and the Link Integrity Check, identically on both platforms. Hosts keep reconnect strategy and the transport lifecycle: they request Reconnecting, Rescanning, Disconnecting (Android only) and Error through typed engine calls and react to the engine's timeout and stale events. The engine and Board Probe record their connection diagnostics through `DiagnosticsSink`, so both platforms log the same events; hosts add board identity and connection context to each one. Linking (`BoardLinkFlow`) runs Board Probe finalize in the core: it asks the host for a link session through `BoardLinkHost` and waits for the host to report the fresh board and motor config saves. Remote input (Board Move, Remote Tilt and the `RemoteInputArbiter` that decides which of them owns the Refloat remote input) is core code too; hosts supply the transport, the trust gate and the Refloat move generation. Alert Rule evaluation (`AlertEngine`, with the legal-mode overlay and config-relative thresholds) and the Board Warning detectors are core code as well; hosts load the rules, play sounds and speech, post notifications and store Board Warnings.

## Considered Options

- **Keep one module and guard phone code with `#if os(iOS)`:** rejected. Guards spread to every file a phone framework touches, and nothing stops new coupling.
- **Allowlist core files inside `ios/` and `android/`:** rejected. The core could still see phone files, so isolation would depend on reviewers instead of the compiler.
- **Share one cross-platform core (Kotlin Multiplatform):** rejected for now. Swift and Kotlin stay idiomatic peers linked by `@parity`.

## Consequences

- Moving code into the core makes its API `public`. Swift `package` access is not used, because a standalone watch target sits outside the package.
- `lint:android` (`WrongThread`) covers the host library and the core JVM module, which applies the standalone `com.android.lint` plugin. The Swift core types are not yet `@MainActor`: the iOS `BoardSessionController` that calls them is not main-actor isolated.
- ADR 0034 (CoreBluetooth restoration) stays a host concern. ADR 0049's BLE write-safety guarantees stay in the GATT client until Board Move and Remote Tilt move into the core.
- `scripts/core-isolation.test.ts` rejects phone imports in core sources, CI builds the Swift core for watchOS, and `test:core:jvm` runs the Kotlin core without Robolectric or Expo prebuild.
