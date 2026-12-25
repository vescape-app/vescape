# Vescape App Glossary

This context defines the shared language for the Vescape app. The app centers on live board state, ride recording, ride history, and safety-sensitive Refloat tuning.

## Language

**Accessory**:
A saved external hardware unit that provides inputs, receives outputs, or reports its own telemetry to Vescape.
_Avoid_: Board, sensor module (when referring to accessories generally)

**Accessory Binding**:
A rider-configured relationship that maps an Accessory input or Board telemetry to an Accessory output or Board action.
_Avoid_: Sync, hardware mapping

**Accessory Manifest**:
What an Accessory declares about itself on every connection: its persistent Accessory ID, display name, firmware version, agreed protocol version, and Accessory Capabilities. Read again on each reconnect before saved settings are trusted.
_Avoid_: Accessory info, device descriptor

**Accessory Capability**:
One thing an Accessory declares it can do, identified by a stable local id and a capability type. Types the app recognizes have predefined behavior; unrecognized ones are shown as unsupported rather than hidden.
_Avoid_: Sensor, feature, channel

**Accessory Compatibility**:
The app's verdict on a read Accessory Manifest: supported, no common protocol version, or no capability the app can drive. Distinct from reachability: an Accessory can answer perfectly and still be unusable.
_Avoid_: Accessory status, supported flag

**Sensor Tilt Calibration**:
The near and far ground clearances in centimetres, correction direction, and maximum Remote Tilt input defining a board-mounted distance sensor's Accessory Binding, with less clearance producing stronger correction.
_Avoid_: Sensor sensitivity (for the full calibration)

**Board**:
A saved rideable device that can be connected over BLE and may expose one motor controller through CAN.
_Avoid_: Device, controller, scooter

**Board Tombstone**:
A deleted Board's surviving row, marked by a deletion stamp. The Board leaves every Rider-facing list but stays resolvable by id, so Ride History can still name the Board that produced it. Its configuration is hard-deleted; its telemetry and Tune Profiles are not (ADR 0028).
_Avoid_: Soft delete, archived Board

**Board Link**:
The saved, probe-confirmed reachability details for a Board, including BLE peripheral id, selected Board Transport, and capabilities or firmware facts discovered for that transport.
_Avoid_: Pairing, connection settings, device config

**Board Link Version**:
The app-defined version of which facts a Board Link was created to capture.
_Avoid_: Link schema, probe schema, capability version

**Stale Board Link**:
A saved Board Link whose probe-confirmed facts no longer match the connected controller or stop being observed.
_Avoid_: Broken link, invalid board, firmware error

**Link Integrity Check**:
A background live-session re-probe that compares saved Board Link facts with the connected controller before firmware-dependent commands are trusted.
_Avoid_: Health check, version check, preflight

**Board Session**:
The lifecycle of a single live BLE-bound connection to a Board, from connect attempt through disconnect. Owns the in-flight identity used to discard stale callbacks across reconnects. Distinct from Ride Recording, which is the persisted ride capture.
_Avoid_: Session, connection, BLE session

**Board in Reach**:
A linked Board the phone currently hears nearby while the app is visible and has no Board Session. It says nothing about being connected, and the app never switches to one by itself.
_Avoid_: Nearby device, available board, online board

**Board Transport**:
The resolved path used to reach a Board's telemetry: Direct (the BLE-connected controller is the data source) or CAN-forwarded to a specific CAN id. A durable per-Board fact, not per-session. Absence means the transport has not been detected yet.
_Avoid_: Connection path, routing, channel

**Board Firmware Identity**:
The probe-confirmed firmware identity of a Board controller, including Refloat package version when available.
_Avoid_: Refloat version, firmware string, fw version, tune version

**Board Probe**:
A pre-save check that a scanned BLE peripheral can produce telemetry over at least one Board Transport and produce a Board Link. The rider-facing UI calls running a Board Probe "linking" (and re-running it "re-linking"): the screen, buttons, and progress timeline say "link", while the domain and code keep "Board Probe" for the act and "Board Link" for the saved result.
_Avoid_: Validation, test connection, scan

**App Storage Failure**:
A condition in which the app's local storage is unusable and affected capabilities cannot reliably read or save their durable data.
_Avoid_: App critical error, Board disconnection

**Live State**:
The current app-visible snapshot of board connection, GPS, scan, recording, and recent telemetry state.
_Avoid_: UI state, cached status

**Telemetry Sample**:
A single decoded board data point captured from the connected board.
_Avoid_: Packet, frame, event

**Telemetry Chunk**:
One Board's sealed **Telemetry Samples** for one wall-clock minute, stored as a single encoded record. Once a minute is sealed, its samples exist only in the chunk. Samples recorded since the last launch wait in the write buffer until the Telemetry storage Maintenance Job seals them at the next launch or after Restore or Clear all. Readers see chunks and buffer as one stream, and a late sample, delete or trim rewrites the chunk (ADR-0045).
_Avoid_: frame batch, minute bucket

**Telemetry Stale**:
A live Board Session condition where expected telemetry samples stop arriving.
_Avoid_: Stale Board Link, disconnected

**Metric Sanitizer**:
A rule that marks an implausible telemetry-derived value as excluded from ride metrics without changing the original sample.
_Avoid_: Filter, smoother, cleaner

**Free Spin**:
The wheel turning without the rider's weight on it: in the air, or slipping. Found from Board telemetry, as a fast speed climb on little motor current, and kept until the Board is loaded again. Its samples are excluded from every speed metric and Max Duty.
_Avoid_: Wheel spin, air spin

**Metric Exclusion**:
A durable annotation that explains why a metric value from a Telemetry Sample was left out of one or more ride metrics.
_Avoid_: Deleted value, hidden sample, rejected packet

**Battery SoC Estimate**:
The processed battery charge percentage, IR-compensated then median-windowed over a configurable interval, that the app displays and evaluates battery **Alert Rules** against, while raw pack voltage stays the **Telemetry Sample**.
_Avoid_: Battery level, voltage percent, smoothed battery (in raw-telemetry contexts)

**Live BMS Series**:
The native-retained, in-memory series of smart-BMS per-cell-group voltages and balancing state, held within the recent live-telemetry window (`liveHistoryLimit`, default 5 min) and never persisted. Native retains it continuously during a **Board Session** (the BMS is already polled, so retention is free) but it crosses the bridge to JS only on demand, while the battery-detail view is focused, so that view can scrub cells at any past moment in the window. The always-on cell **spread** (delta) is not part of the 30Hz telemetry frame nor persisted with telemetry history; it is derived from the latest smart-BMS frame on the BMS event pipe (`onBms`, ~4Hz), which flows continuously and independently of the battery-detail view. Used to watch battery sag and spot a cell group breaking away from the pack in real time, not to track battery health over the pack's life. Dies with the **Board Session** or as it rolls off the window.
_Avoid_: Battery Diagnostic Snapshot, BMS telemetry sample, cell voltage log, battery ride sample, BMS history

**External Battery**:
A battery whose BMS has its own Bluetooth connection, saved by the rider and read directly by the phone. Standalone or associated with one Board; a Board can have several. Read-only, and separate from an **Accessory** (no manifest, capabilities, or bindings) and from the controller-reported smart BMS behind the **Live BMS Series**.
_Avoid_: Battery accessory, Bluetooth BMS, SSBMS (as the general term)

**GPS Fix**:
A single phone location sample used for live map position or ride recording.
_Avoid_: Location event, GPS point

**GPS Power Mode**:
How hard the phone's GPS is currently being driven, and therefore what it costs: `off` when nothing
justifies a fix, `map` for foreground-only delivery to a **Rider** looking at the app, `ride` for
background delivery at full rate during a **Board Session** or a **Public Ride**. Native resolves it
from app visibility, the Board Session, **Idle Pause**, public sharing and replay; JS reads
it and never asks for a mode. The GPS is armed for a reason, and the mode names the reason.
_Avoid_: GPS accuracy setting, location mode, tracking level

**Ride Dropout Grace**:
The bounded window after a **Board Link** is lost during which a **Board Session** still counts as a
ride for **GPS Power Mode**. Inside it the drop is a dropout and fixes keep flowing at `ride` strength
so the **Ride Track** survives; past it the board is treated as powered off, the ordinary way a ride
ends, and GPS stands down even though the Ride Recording and the reconnect loop both continue.
_Avoid_: Reconnect timeout, GPS grace period, disconnect window

**Ride Recording**:
One **Board**'s ride as Ride History derives it from recorded data: that Board's **Telemetry Samples**, with an optional **Ride Track**. A new Ride Recording starts on a Board change, when consecutive Telemetry Samples are more than `rideSplitGapMinutes` apart, or at an explicit Stop Recording; disconnects, app kills and Idle Pause do not split it. GPS-only stretches attach to the preceding ride and never start one. There is no stored recording identity.
_Avoid_: Session recording, raw recording

**Ride Track**:
The durable sequence of **GPS Fixes** recorded during one **Ride Recording**, stored on its own and not attached to **Telemetry Samples**. Every fix the phone produced while the ride is recording, outside **Idle Pause** and enabled **Privacy Zones** is kept with the accuracy it was reported at, including poor ones; how good a fix must be to draw a route or derive a value is a read-side decision, never a discard-on-write one. A Ride Track survives spans where the **Board Link** dropped and no telemetry existed, up to the **Ride Dropout Grace**; past that the phone stops producing fixes and the track ends where the riding did.
_Avoid_: Route, GPS trace, location history, breadcrumb

**Ride Track Chunk**:
One Board's packed **Ride Track** for one wall-clock minute, stored as a single encoded record. Fixes are recorded and uploaded one by one during a ride, and the Telemetry storage Maintenance Job packs closed minutes afterwards; once packed, those fixes exist only in the chunk. Readers see chunks and single fixes as one track, and a late fix, delete or trim rewrites the chunk (ADR-0065).
_Avoid_: route preview, GPS batch, track segment

**Place**:
A rider's private, saved location (such as Home, Work, or a custom spot with a curated icon) stored on the phone in `places`, distinct from a public **Map Point** and an ephemeral **Direction Point**. A Place can optionally carry an enabled **Privacy Zone** with a configurable radius.
_Avoid_: Saved point, personal Map Point, private Map Point

**Privacy Zone**:
An optional geographic suppression area attached to a **Place** (`privacy_zone_enabled = 1`) where **Ride Recording** data is dropped on write and **Rider Presence** is suppressed.
_Avoid_: Save area, safe area, hidden zone

**Ride History**:
The persisted list of past ride recordings and their derived samples, routes, markers, and summaries.
_Avoid_: Playback, logs

**Ride Weather**:
The weather a ride or **Favorite** was ridden in, folded natively from stored Weather Observations over its time range: the time-dominant condition, the temperature range, the strongest gust and the minutes of rain. Approximate by design: it is the conditions the app last fetched for the area, belongs to time rather than to a **Board** or place, and a ride without an applicable observation simply has none.
_Avoid_: ride forecast, weather log

**Maintenance Job**:
App-owned work that brings already-stored data up to date with the current app, such as rebuilding ride summaries or filling in missing ride weather. Each job has its own version; a job whose stored data predates its version is stale and runs again on its own, without the Rider asking. Jobs run one at a time and never change the ride being recorded. Per-row conversion of existing data after a schema change and retention clean-up (as steps of the Cleanup job) are Maintenance Jobs, never migration code or separate runner paths.
_Avoid_: Background job, data upgrade, migration, rebuild history, task

**Ride History Marker**:
A map-visible point in Ride History that explains a ride boundary, connection loss, interruption, or notable recording condition.
_Avoid_: Telemetry marker, debug marker, log point

**Moving Window**:
The span of a Ride Recording from its first to its last movement evidenced by **Telemetry Samples** or **Ride Track**, including GPS-only stretches. A Telemetry Sample counts as moving when it is not excluded from speed metrics (so low-speed and free-spin samples do not count). Leading and trailing non-moving spans fall outside the Moving Window; internal stops (photos, cooldown) stay inside it. Drives history-timeline trimming and the moving ride time shown in stats. A Ride Recording with no movement evidenced by either stream has no Moving Window and is not shown in Ride History; legacy recordings with an unknown Moving Window fall back to their full wall-clock span.
_Avoid_: Trim range, active range, ride duration

**Idle Pause**:
A temporary state of a Ride Recording in which both **Telemetry Sample** and **Ride Track** persistence halt on the first disengaged Refloat Telemetry Sample, while the Board Session stays live at a reduced poll rate and auto-resumes on the next engaged sample. RUNNING, TILTBACK, and WHEELSLIP count as engaged, even at zero speed. Paused polling stays at about 1 Hz, accepting about a second of resume latency. Cuts battery, stored frames, and bucket sample counts together while the board is parked.
_Avoid_: Stop recording, auto-stop, sleep, parked mode

**Favorite**:
A user-created, optionally named durable time range over Ride History, created by trimming a past ride to the span the rider wants to keep. A ride may produce multiple Favorites. Its name can be changed or cleared later, and re-trimming updates its range and recomputed summary while preserving its identity and Favorite Media. A Favorite pins its telemetry range: history deletion skips favorited ranges, and removing a Favorite only unpins. It never deletes telemetry. Owns its Favorite Media.
_Avoid_: Favorite ride, segment, bookmark, saved ride

**Favorite Media**:
A photo or video the rider explicitly attached to a Favorite, copied from the OS picker into app storage owned by that Favorite and recorded in the native Favorite Media manifest. Placed on the map using a nearby recording-backed GPS fix by capture time. Deleted together with its Favorite.
_Avoid_: Media History Asset, ride photo, gallery match, uploaded media

**Map Point**:
A globally shared, Account-authored map-visible location that is independent from Ride Recording and Ride History. A Map Point describes a categorized riding place such as a drop, bonk, trail entry, viewpoint, or charging place; a personal navigation target is not a Map Point. Reading a Map Point needs no account; contributing or changing one requires sign-in.
_Avoid_: Marker, GPS point, telemetry marker, direction point

**Direction Point**:
One rider's private navigation target on the map, stored on the phone only. It is not a Map Point: it is never shared as a place, has no category, author or reactions, and Public Ride presence reads it natively.
_Avoid_: Direction map point, navigation Map Point, destination marker

**Navigation**:
The rideable path from the rider to their **Direction Point**, following real ways rather than a straight line. Navigation exists exactly while a Direction Point is set and is native-owned so it survives backgrounding. Native recalculates it when the rider is farther from the path than the **Reroute Distance**. It describes where the rider could go and is never **Ride History**, which records where they did go.
_Avoid_: Route, ride route, navigation mode, guidance, directions

**Route Progress**:
Where the rider is along their **Navigation** right now: the point on the path nearest to them, how far is left to the **Direction Point** from there, and the bearing to an aim point a short way further along. It is derived and never stored, it changes with every **GPS Fix**, and it ends with the Navigation it belongs to. The same projection splits the drawn path into passed and remaining, and measures how far the rider is from the path.
_Avoid_: Navigation progress, route position, ETA, remaining route, navigation fix

**Reroute Distance**:
How far the rider may be from their **Navigation** path, measured from the **Route Progress** projection, before native recalculates the path. A rider setting, 50 m by default.
_Avoid_: Off-route threshold, reroute threshold, deviation limit

**Navigation Profile**:
The kind of ways a **Navigation** may follow, such as footpaths or cycleways. The rider chooses it while looking at a path and the last choice carries to the next Navigation. It is not a **Map Camera Profile**, which is camera behavior, nor a **Tune Profile**, which is board settings.
_Avoid_: Navigation mode, routing mode, travel mode, way preference

**Map Point Reaction**:
One Account's `up` or `down` vote on one Map Point. A reaction belongs to exactly one Account and one Map Point, changing it replaces the row, and removing it deletes the row. The score is derived by adding up votes and subtracting down votes; it is never stored on the Map Point.
_Avoid_: Like flag, liked point, reaction column on Map Point

**Map Camera Controller**:
The app-owned volatile coordinator for map camera position, zoom, pitch, heading, padding, animation, and transitions between live follow, manual browse, and ride history framing.
_Avoid_: Map manager, map state manager, camera helper

**Map Camera Intent**:
A user or app request for the Map Camera Controller to choose the next camera state, such as following live GPS, browsing manually, or framing ride history.
_Avoid_: Camera command, map action, imperative camera call

**History Camera Refinement**:
The Map Camera Controller's in-flight adjustment from approximate Ride History framing to exact route framing for the same selected ride.
_Avoid_: Second jump, route correction, recenter after load

**Map Camera Profile**:
A named camera behavior used by the Map Camera Controller to derive heading, zoom, pitch, padding, and animation policy for a view or Map Orientation Mode.
_Avoid_: Tilt setting, view camera hack, mode special case

**Map Orientation Mode**:
The rider's chosen map camera orientation: north up, GPS heading, compass, or free rotate. It says which way the map faces, not where the rider is going.
_Avoid_: Navigation mode, map navigation, heading mode

**Board Config Values**:
The active **Board**'s Refloat configuration as native-owned truth, carrying the field map decoded across the whole schema and, when read in the current **Board Session**, the raw config bytes that alone may base a write.
_Avoid_: Config safety values, settings dump, tune cache, cached config

**Last Known Board Config Values**:
The durable latest successfully read **Board Config Values** for one **Board** and **Tune Compatibility**, immediately usable by read-side consumers but never as a config write base.
_Avoid_: Board config cache, provisional cache, cached config

**VESC-Relative Alert Rule**:
An **Alert Rule** whose threshold remains a field-and-offset relationship to **Board Config Values** instead of copying the field's current number.
_Avoid_: Copied VESC threshold, synced alert value

**Board Config Change Notice**:
A one-time acknowledgement of field-level differences found when fresh **Board Config Values** disagree with the **Last Known Board Config Values** for the same **Board** and **Tune Compatibility**. History is retained as **Board Config Revisions**; the notice only surfaces unacknowledged external changes.
_Avoid_: Board Warning, config warning, config change history

**Board Config Schema**:
The Refloat package's own description of its config fields: ids, types, wire encoding, ranges, enum names and grouping. It is read from the **Board** and identified by its content.
_Avoid_: Field list, tune groups, config XML

**Field Overlay**:
Vescape's own layer over a **Board Config Schema** field: label, order, usual range, placement, risk and an optional hard limit. It never adds a field the schema lacks.
_Avoid_: Field definitions, tune field list, field allowlist

**Config Changeset**:
Only the fields being changed, as field id and new value, applied on top of fresh **Board Config Values**. Every other field keeps the **Board**'s own bytes.
_Avoid_: Profile push, full config write, config patch

**Board Config Revision**:
One distinct verified Refloat config state of a **Board** in its append-only config history, kept with its **Board Config Schema** and its source: a Vescape write, an external change, a revert or an import.
_Avoid_: Tune History Entry, config backup, change log, config snapshot

**Tune History Entry** _(superseded by **Board Config Revision**)_:
Former per-**Tune Profile** snapshot recorded on profile saves. Removed when config history moved to per-**Board** **Board Config Revisions** (ADR 0063).

**Tune Snapshot**:
A read-only view of the board's current Refloat tuning configuration decoded from the board's schema and binary config.
_Avoid_: Tune cache, settings dump

**Tune Profile**:
A user-authored, persisted set of all Refloat tune field values stored in semantic (human-meaningful) units, scoped to a Board. It reaches the board field by field: Save & sync writes only the fields edited in that save, and sending a saved Tune Profile writes only the fields that differ from the board.
_Avoid_: Tune preset, config file, settings backup

**Tune Compatibility**:
The Refloat major/minor version scope in which a Tune Profile is allowed to be used. Patch versions and suffixes do not split it: `1.2`, `1.2.7`, and `1.2.7-postfix` share Tune Compatibility.
_Avoid_: Tune migration, tune schema version, firmware conversion

**Tune Preview**:
A comparative read-only visualization of board-angle response derived from a Tune Profile, synthetic rider-load and terrain inputs, and an idealized board model without motor-power, traction, or nosedive limits.
_Avoid_: Board simulator, ride simulator, physics simulation

**Pitch Input**:
A Tune Preview input representing a bounded pitch rate applied to Board while the gesture is held. Its magnitude controls how quickly angle error is added; it never constrains Board angle. Target, controller current, and speed remain simulation outputs.
_Avoid_: Deck disturbance, rider lean, foot pressure, throttle, acceleration command

**Posi Sensor**:
A footpad sensor mode that treats both sensor zones as one engagement zone.
_Avoid_: Posi switch, dual switch

**Legal Policy**:
The jurisdiction rules currently applicable across Boards, including the Legal Speed Limit, Legal Warning Speed, and Legal Road Status.
_Avoid_: Legal Mode policy, legal settings

**Legal Mode**:
A durable per-Board choice to apply the current Legal Policy through mandatory speed warnings and board-enforced constraints.
_Avoid_: Legal Policy, Police mode, cop mode, inspection mode

**Legal Speed Limit**:
The jurisdiction-defined target maximum riding speed in the current Legal Policy.
_Avoid_: Max board speed, engine limit

**Board Top Speed**:
The rider-entered maximum speed the rider rides a specific **Board** at, held per-Board as a **Board Setting**. Drives that Board's speed gauge full-scale and the km/h thresholds a speed **Alert Preset** level resolves to (a level is a percentage of this value). Not a legal or firmware limit: a personal figure for this Board. Distinct from **Legal Speed Limit** (a legal target) and from any controller top-speed setting.
_Avoid_: Rider Top Speed (former profile-level name), Legal Speed Limit, max board speed, speed cap

**Legal Warning Speed**:
The jurisdiction-defined speed in the current Legal Policy at which Legal Mode starts audible warning feedback before the Legal Speed Limit is reached.
_Avoid_: Alert threshold, warning threshold

**Legal Road Status**:
The jurisdiction-specific rider-facing status of whether this Board category appears road-legal, restricted, unknown, or not road-legal.
_Avoid_: Legal yes/no, police status

**Board Move**:
A deliberate rider command that moves a disengaged Board from the app without starting a Ride Recording.
_Avoid_: Move board, Remote Tilt, throttle

**Firmware-Dependent Command**:
A rider intent that depends on the connected controller's Refloat behavior rather than telemetry alone.
_Avoid_: Runtime command, board action, unsafe command

**Alert Rule**:
A user-defined telemetry threshold, owned by one **Board**, that can trigger board-riding feedback during a live connection to that Board. Comes in three flavors: a **One-Shot Alert Rule**, a **Repeating Alert Rule**, and a **Geiger Alert Rule**.
_Avoid_: Alarm, notification

**One-Shot Alert Rule**:
An **Alert Rule** with a single threshold that announces once per crossing and stays silent until the metric re-arms it.
_Avoid_: Single alert, point alert

**Repeating Alert Rule**:
A single-threshold **Alert Rule** that keeps announcing on a rider-chosen fixed interval for as long as the metric stays past its threshold.
_Avoid_: Recurring alert, nag (informal only), geiger

**Geiger Alert Rule**:
An **Alert Rule** with both a threshold and a thresholdMax whose ticking accelerates with **Alert Range Depth** and holds a sustained tone past thresholdMax.
_Avoid_: Range alert, progressive alert

**Alert Range Depth**:
How far a metric has travelled through a **Geiger Alert Rule**'s band, as a 0–1 fraction that saturates at 1 past thresholdMax; the sole driver of tick cadence.
_Avoid_: Severity, intensity, progress

**Alert Re-Arm**:
The return of a fired single-threshold **Alert Rule** to a state where it can announce again, requiring the metric to fall back past its threshold by a per-metric margin so a value hovering on the line cannot re-announce.
_Avoid_: Reset, cooldown, debounce, hysteresis (the mechanism, not the concept)

**Alert Sound**:
A bundled audio asset used for alert feedback, belonging to exactly one category: single (one-threshold alerts) or geiger (range alerts with progressive ticking). Selected on an **Alert Rule** via its sound type.
_Avoid_: Alert Preset (now the rider's intensity concept), sound effect, ringtone, tone

**Announcement Queue**:
The native, phone-only line every non-critical cue and voice line waits in: connection cues, ride end, Public Ride cues, **Weather Alert** lines, later battery lines. Plays one item at a time by priority (connection › advisory › social), drops items that waited past their expiry, holds non-connection items for a settle window after connect, and yields to telemetry **Alert Rule** sounds and speech, resuming after a quiet gap. **Geiger Alert Rule** ticks never hold it.
_Avoid_: audio queue, sound queue, TTS queue

**Weather Alert**:
An app-authored, forecast-driven voice line about one kind of weather (storm, rain, wind) coming at the rider's location within 3 h, spoken through the **Voice Pack** at advisory priority on the **Announcement Queue**, only while a Board is connected. Storm and rain share one line, storm first; wind runs independently. One tracked event per kind: the first line speaks the real lead time, then a ladder of closer rungs (2 h, 1 h, 30, 15 min, now), each once; a downgrade or delay is silent and the kind re-arms after 30 min clear. Not an **Alert Rule**, not an **Alert Preset**, not a **Board Warning**; it has no visual.
_Avoid_: weather warning, weather notification, rain alert rule

**Alert Preset**:
A rider-selected intensity level for one telemetry metric (battery, speed, duty, motor temperature, controller temperature), stored as one **Alert Rule** row whose sound string is `preset(<level>):<key>=<value>,…`, the level plus the rider's options (e.g. `geiger=mid`), nothing else. Native expands it at load into one rule per point of the shipped preset definition, which owns every point's threshold and sound, so changing the definition updates every rider without a migration. Each Board has at most one preset row per metric, stored only when it differs from the app default `preset(normal)` with no options; a missing row means that default (picking Normal with no options removes the row), and Off is `preset(off)` with its options kept. The rider's own **Alert Rules** for the same metric sit beside it and fire together. Motor and controller temperature are independent presets.
_Avoid_: Alert Sound (the audio asset), Alert Level as a rules concept, warning pack

**Alert Message Template**:
A user-authored spoken phrase on a single-threshold **Alert Rule** that may include current alert-value placeholders and is spoken by native text-to-speech when the rule fires.
_Avoid_: TTS sound, voice preset, notification text

**Voice Pack**:
A bundled set of pre-generated spoken lines per **Message Key** plus value clips, chosen app-wide by the Voice setting (by default the voice the selected effects pack names). A voice announcement plays the severity sound, then the line with its value; it never contains beeps.
_Avoid_: TTS, voice preset, sound pack

**Message Key**:
The name of what an announcement says (`battery`, `motorTemp`, `controllerTemp`), resolved by the **Voice Pack** to its most specific line: `<key>.<severity>`, else the generic `<key>`, else the severity sound only.
_Avoid_: message text, template

**Voice Detail**:
The app-wide amount of speech for preset alerts and app sounds: Off, Minimal, Standard, or Full. It sets which events speak and how much each says, from the shortest wording (Minimal) to varied lines with occasional endings (Full). Custom **Alert Rules** always speak, in its wording.
_Avoid_: voice level, verbosity, voice volume

**Watch Mirror**:
The app on the rider's wrist that mirrors phone-owned live state and provides rider controls. Navigation and Public Ride can remain live without a Board Session. The wrist sends rider commands and reports its own awake state. Implemented by the **Wear OS Mirror** on Android and the **watchOS Mirror** on Apple Watch.
_Avoid_: Wear Mirror (bakes in Google's Wear OS brand; use for the Android impl only), watch app, companion (Companion names the CompanionDeviceManager board-presence association, not the watch)

**Watch Frame**:
The compact, throttled telemetry snapshot the phone pushes to a **Watch Mirror** to drive its display. Distinct from a **Telemetry Sample** (raw, per-packet) and from **Live State** (the full app snapshot sent to JS).
_Avoid_: Watch payload, wear message

**Watch Map**:
The **Watch Mirror** presentation of the Rider's position, recent ridden trail, Navigation and nearby **Public Ride** Riders. It shares one camera across its layers and can remain visible without a **Board Session** or Navigation. The phone supplies its data; it owns no separate recording or location history.
_Avoid_: Navigation overlay (the map also works without Navigation), watch recording

**Ride Together Frame**:
The compact snapshot of nearby public riders the phone pushes to a **Watch Mirror**: the Rider's own course and, for every other **Rider**, where they are relative to the Rider plus the few facts worth a glance. Independent of the **Watch Frame**, so it flows with or without a **Board Session**.
_Avoid_: Group watch payload, roster push, rider feed

**Standalone Watch**:
The wrist app operating without an active phone app, running its own **Board Session**, local **Alert Rule** evaluation, and **Ride Recording** against a saved **Board** and offloading captured data back to the paired phone. Distinct from **Watch Mirror**, where the phone owns the Board Session and recording (ADR 0066).
_Avoid_: offline watch, autonomous watch, watch mirror standalone

**Watch Ride Batch**:
A self-contained, sealed bundle of locally captured **Telemetry Chunks**, **Ride Track Chunks**, **Ride History Markers**, **VESC Fault Occurrences** and captures, telemetry **Board Warnings**, and latest battery and odometer readings that a **Standalone Watch** transfers to its paired phone for ingest and commit confirmation (ADR 0066).
_Avoid_: watch export, watch sync payload, watch log

**Watch Takeover**:
An explicit Rider-initiated one-way handover of an active **Board Session** from a **Standalone Watch** back to the paired phone, transferring recording intent and any open **VESC Fault Occurrence** so the ride continues without splitting (ADR 0066).
_Avoid_: watch yield, session steal, phone reconnect

**Board Warning**:
An app-detected abnormal Board condition worth the rider's attention, such as excessive cell-voltage spread, unstable telemetry readings, or a dangerous VESC/Refloat setting. Detected natively, keyed one-per-problem-kind per Board (re-detection updates the same warning rather than duplicating it), and carries a severity of warn or critical. Stored durably like automotive fault codes: it clears automatically when its detector re-evaluates with real data and the condition is gone, and the rider may clear it manually, but a still-true condition simply re-fires it. Detection logic is app-authored (unlike a rider-authored **Alert Rule**) and the finding is rider-facing (unlike a debug-facing **Diagnostic Event**).
_Avoid_: Board alert (collides with Alert Rule), fault (reserved for VESC firmware fault codes), board issue, health event

**VESC Fault Occurrence**:
A durable Board-owned record of one Refloat fault activation observed live during a Board Session, independent of Ride Recording, Ride History, Board Warnings, and Diagnostic Events.
_Avoid_: Fault sample, Ride History fault, Board Warning, Diagnostic Event

**VESC Fault Capture**:
The recent decoded Board samples copied when a live VESC Fault Occurrence begins, covering up to five seconds before detection at the Board Session's achieved telemetry rate.
_Avoid_: Ride Recording, Telemetry Sample snapshot, Debug Recording, raw BLE trace

**Controller Fault Log**:
The raw output of the VESC terminal `faults` command, read once when the rider opens the VESC faults drawer while the Board is connected and stopped. It is ephemeral diagnostic text: never parsed, persisted, or converted into a VESC Fault Occurrence or Board Warning.
_Avoid_: VESC Fault Occurrence, fault-register snapshot, automatic fault audit

**VESC Fault Collection**:
A default-on App Setting that acts as a fault-specific kill switch. Turning it off stops new live fault occurrences, captures, and fault-driven indicators without deleting existing evidence or disabling manual Controller Fault Log reads.
_Avoid_: Board Warnings switch, fault dismissal, clear fault register

**Debug Recording**:
A developer-facing `.jsonl` capture of one Board Session (raw BLE traffic, session-state transitions and GPS fixes) plus a `meta` header describing the board it was recorded from. Recorded on-device and exportable for offline analysis or detector replay. Replaying one runs an ordinary **Board Session** of a **Board** the rider picks, with a **Simulated Board** standing in for the hardware; the recording owns that session's position for its whole duration. Not a **Ride Recording** (no telemetry-sample persistence, not rider-facing) and not part of **Ride History**, though a replayed session records rides like any other.
_Avoid_: session log, BLE dump, trace

**Simulated Board**:
The stand-in for board hardware during a **Debug Recording** replay. It plays the recording's telemetry and GPS at their recorded offsets, answers the app's requests from the replies the recording holds (firmware, Refloat info, config XML and values), and keeps the state a board would keep: config writes, lights. Transport, **Link Identity** and poll interval come from the recording, not the **Board** row. A request the recording never answered gets no reply.
_Avoid_: fake board, mock board, replay transport

**Virtual Board**:
A dev-only stand-in for board hardware, served by `bun run virtual` on the developer's Mac and controlled from its web page. The app discovers it through the **Virtual Hub** next to BLE boards, reaches it over a WebSocket in place of BLE, and runs an ordinary **Board Session** against it: handshake, polling, reconnect and Config RW all take their real paths. Unlike a **Simulated Board**, it plays nothing back on its own. A ride model drives telemetry, BMS cells and GPS from keyboard or gamepad input, and link faults and config-write outcomes are injected on demand. Compiled out of release builds.
_Avoid_: remote board, board simulator, fake board

**Virtual Hub**:
The `bun run virtual` server seen as a host of several **Virtual Boards**, each with its own `vb:` id, power, topology and backend: fixture bytes, or a real firmware and Refloat pair run on the Mac. It advertises the powered boards so the app can discover them as it would scan for BLE boards, and hosts **Virtual Batteries** the same way.
_Avoid_: board farm, virtual server

**Virtual Battery**:
A dev-only stand-in for an **External Battery**, hosted by the **Virtual Hub** with its own `vbat:` id. It answers the BMS protocol with its own cells or with the pack of a **Virtual Board** it follows, and flags any request that is not a read. Compiled out of release builds.
_Avoid_: fake BMS, battery simulator

**Replay Warmup**:
An opening stretch of a **Debug Recording** fed into live display state before playback starts, stamped backwards from the start so the live charts, Battery SoC window and trail come up already filled. It raises no alerts and records nothing. Playback then runs at 1× from the end of the warmup.
_Avoid_: fast-forward, playback rate, replay speed

**App Setting**:
A user-controlled app preference that affects app behavior across boards unless explicitly scoped elsewhere.
_Avoid_: Option, config

**Rider Units**:
An app-wide preference for the units used to show, enter, and announce speed and distance, without changing the underlying measurements or the physical meaning of saved thresholds.
_Avoid_: Board units, telemetry units

**Settings Drawer**:
The edge drawer behind the top-right button on the main screen: the **Vescape Account**, the app's live self-status (sync, version, storage), the few settings worth one tap, and one link to All settings for everything else. Its button wears whatever inside it needs attention (a required update, or a running sync with its progress) the way the Social button wears an active **Public Ride**.
_Avoid_: settings menu, settings popover, quick settings

**Board Setting**:
A rider-adjustable preference or soft state scoped to one **Board**, stored schemalessly per Board (key-value). Distinct from Board identity and probe-confirmed facts (name, **Board Link**), which are structured Board fields. Examples: battery configuration, **Board Top Speed**, dismissed **Board Warnings**.
_Avoid_: Board config, per-board App Setting

**Release Policy**:
The app-version compatibility boundary that may identify the latest release, issue an Update Warning, impose an Online Block, or exceptionally impose an App Block.
_Avoid_: Force Update, minimum version, version warning

**Update Warning**:
A Release Policy outcome that urges an affected app version to update without changing capability availability.
_Avoid_: Online Block, update available, soft block

**Online Block**:
A Release Policy outcome that denies Online Capabilities for an affected app version while leaving local capabilities available.
_Avoid_: Warning, soft block, server block

**App Block**:
An exceptional Release Policy outcome that requires an update before normal app UI continues without ending already-running Board work.
_Avoid_: Force Update, hard block, kill switch

**Community Message**:
A server-authored, rider-facing communication that may inform, warn, or announce without changing capability availability.
_Avoid_: Release warning, push notification, server error

**Ride Notice**:
A short-lived, rider-facing card that a native source posts on the phone so the rider can see what needs attention: severity, title, details and, optionally, a location and phone-only actions such as Show on map. Keyed per source, so a re-post updates it in place. It ends when the source clears it or it expires, is never saved, and a dismiss on the phone or the **Watch Mirror** dismisses it on both. The wrist mirrors it as a card with a haptic. It never becomes a system notification, but it shows on the ride notification or Live Activity while one exists. It is not an **Announcement Queue** item (sound), a **Board Warning** (durable Board finding) or a **Community Message** (server-authored).
_Avoid_: Notification, alert, toast, banner, inbox

**Online Capability**:
An app capability that depends on the Vescape server and remains separate from local Board, recording, history, and tuning capabilities.
_Avoid_: Server feature, cloud feature, online mode

**Service Config**:
The server-issued set of third-party service tokens (Mapbox, Mapy) the app needs to draw maps. Native keeps the last successful answer across launches and falls back to the tokens baked into the build until the server has answered once; a service missing from it is off.
_Avoid_: API keys, env config, remote config

**Diagnostic Event**:
An app-observed abnormal condition that helps explain board connection, telemetry, tuning, recording, or UI failures. Local debug evidence, not Ride History: native keeps 30 days and prunes older events at app start.
_Avoid_: Error log, debug session, crash report

**Problem Report**:
A rider-submitted bug, performance, or support report sent from the app or `vescape.app/report` carrying a description, optional contact, an optional structured diagnostic bundle (device/storage stats, **Diagnostic Events**, **App Settings** without saved GPS coordinates, **Board** and **Board Config Values** snapshots), and optional arbitrary attachments (files, **Debug Recordings**, or ride exports). Stored privately on the server for operator review in the Admin Panel. The contact, bundle and attachments are never published; the description and basic device and app details may become a public GitHub issue.
_Avoid_: Support ticket, feedback form, crash dump

**Public Ride**:
An Account's opt-in live sharing, controlled by a native off, hours or always switch and an Everyone / Friends visibility choice (`everyone` shares with nearby riders within 40 km and friends at any distance; `friends` shares with friends only). On the phone and Watch Mirror, the Nearby list, offscreen arrows and watch radar show riders within 50 km, while friends remain visible on the map at any distance. The relay stores positions by Account, GPS time and visibility. For 30 days the Nearby list shows a rider's latest stored position within 40 km to riders around it, signed in or not, as whole kilometres and the day only, never on the map; positions shared with friends count for friends only. Private Ride Recording stays local and independent.

**Crew Ride**:
A server-derived shared ride from Public Rides that stayed together. Each participant contributes their together stretch. Solo Public Rides are never listed on the web.

**Rider**:
A Vescape Account with a unique nick and optional nationality. The newest phone connection represents the Account.

**Vescape Account**:
An optional online identity that never gates the app's local, offline-first capabilities or ownership of local data.
_Avoid_: Rider profile, User, Profile

**Device Token**:
A server-issued, phone-local bearer credential provisioned from a signed-in **Vescape Account** and stored in native secure storage (Android Keystore / iOS Keychain). Native online work (including **Sync**, **Public Ride**, and **Rider Month Stats**) authenticates with the Device Token directly without going through JS or Clerk on every request.
_Avoid_: Session token, Clerk JWT, API key

**Sync**:
Native, background upload of durable local data to the signed-in **Vescape Account**, split into **Sync Tiers**. It doubles as an automatic off-phone copy, but it is not a **Backup**.
_Avoid_: Cloud backup, backup (for the cloud upload)

**Backup**:
A manual local `.zip` export of the phone's database from Settings → Database, which can be restored on this or another phone. Never uploaded by itself.
_Avoid_: Sync, cloud backup

**Sync Tier**:
One of the three groups of synced data. **Core** (app settings, Boards, Board settings and warnings, alerts, tune profiles, Board config, Accessories, and their deletions) always syncs once signed in, on any network. **Places** (Places and their deletions) and **Rides** (Favorites, telemetry, track points, ride markers, Diagnostic Events, VESC fault records, and their deletions) are each opt-in per phone and off by default; Rides is the only tier held by Wi-Fi only. Turning Places or Rides off stops future uploads without deleting server data.
_Avoid_: Sync level, premium sync, partial backup

**Sync Batch**:
One byte-budgeted JSON payload posted by native **Sync** to `POST /api/sync`, carrying ordered pending rows across synced tables and **Sync Actions** in dependency order.
_Avoid_: Backup payload, sync chunk, upload packet

**Sync Cursor**:
One table's durable high-water mark in `sync_cursors` (`uploaded_seq`), tracking the highest local `sync_seq` (or monotonic row id) confirmed accepted by the server. Advances only after a `200` response and only if no database replacement intervened.
_Avoid_: Sync timestamp, last sync time, watermark clock

**Sync Action**:
An append-only row in `sync_actions` recorded inside the same transaction as an explicit Rider deletion (for a single entity or a Favorite-trimmed telemetry time range) so **Sync** propagates intentional deletes without propagating local retention sweeps.
_Avoid_: Tombstone (reserved for **Board Tombstone**), delete event, soft delete

**Sync Binding**:
The single-row record in `sync_binding` tying local **Sync Cursors** and **Sync Actions** to one `(account_id, server_base_url)` pair. Switching Accounts, deleting the Account, or restoring a database resets the binding and cursors so another Account's synced data is never mixed with stale progress.
_Avoid_: Sync account, backup link, cloud session

**Rider Month Stats**:
A Rider's locally computed Ride History aggregates for one phone-local calendar month, shared with the server while signed in and shown on the Rider's profile alongside totals. Contains distance, ride count, ride time, speed records and averages, longest ride, and battery energy totals; no tracks or local ride identifiers.

**Rider Presence**:
A **Rider's** live shared snapshot during a **Public Ride**: location and heading from the phone **GPS Fix**, the phone's own battery, their **Direction Point** when set, plus optional speed, **Battery SoC Estimate**, motor and controller temperatures and Board name when a **Board Session** is live. Ephemeral and server-relayed, not persisted on the phone; public positions are stored by the server, suppressed while the Rider is inside a **Privacy Zone**. A Rider with no recent Rider Presence goes stale. A disconnected Rider stays away at the last position until the relay expires it.
_Avoid_: Position update, presence ping, location share, group telemetry

**Rider Signal**:
A **Rider's** call to nearby public riders and friends about themselves, whether something is wrong or they just stopped: one fixed kind (rider down, minor injury, serious injury; battery dead, flat tire, overheating, board fault; wait for me, break), pinned at the location it was sent from. Kinds rank by what the group should do: a serious injury first, then a minor injury or a board problem, then the heads-ups: a rider down (a small crash; the Rider escalates it by sending a minor or serious injury), a wait, and a break. Every other Rider hears it and sees it on the map. Distinct from **Rider Presence**: it keeps its own frozen location and lifetime, and it is shared even inside a **Privacy Zone**, because sending one is an explicit opt-in. A Rider has at most one; a new kind replaces it, and it ends when the Rider clears it, after 90 minutes, or when they leave. Away Riders keep theirs until it ends. Ephemeral and server-relayed like Rider Presence.
_Avoid_: SOS, alarm, alert, distress call, help request

**Ride Hazard**:
A danger a **Rider** marks on the trail for nearby public riders: one fixed kind (water's edge, rough terrain, obstacle, police), pinned where it was marked. About the place, not the Rider: a Rider holds one Ride Hazard alongside their **Rider Signal**, and a new one replaces only the previous hazard. It follows the Rider Signal's lifetime (90 minutes, cleared only by the sender) and Privacy Zone exception, but other Riders hear it only as they approach it, never when it is marked.
_Avoid_: Hazard signal, warning, POI, map point

## Relationships

- A **Board** has at most one **Board Link**; absence means the Board is offline-only or not yet linked.
- A **Board Link** has exactly one **Board Transport**.
- A **Board Link** has one **Board Link Version**.
- A **Board Link** is only saved after a successful **Board Probe** has read and persisted **Last Known Board Config Values**; a config read or decode failure fails the probe.
- An outdated **Board Link Version** keeps telemetry available but requires re-link before firmware-dependent commands.
- A **Board Link** may include a **Board Firmware Identity** for the selected **Board Transport**.
- A missing **Board Firmware Identity** does not invalidate a **Board Link**, but it is unusual and should be visible during linking.
- A **Board Link** without **Board Firmware Identity** supports telemetry but not firmware-dependent commands.
- A re-link is the rider-initiated durable refresh of a **Board Link**; it runs a full **Board Probe** and replaces the whole link.
- A **Board Session** runs a background **Link Integrity Check** without delaying telemetry or changing the selected **Board Transport**.
- A **Link Integrity Check** verifies saved capability facts but does not discover new hardware capabilities; new capabilities require a full re-link.
- Native owns **Link Integrity Check** truth; app UI only displays the resulting state.
- A **Tune Snapshot** requires a trusted **Board Link** because tune field identity depends on the connected controller.
- A valid **Board Link** guarantees **Last Known Board Config Values** for its **Board** and **Tune Compatibility**; an incompatible link version requires re-link so this invariant has no optional legacy case.
- A **Board Session** starts with **Last Known Board Config Values**, then reads fresh **Board Config Values** once after link trust and refreshes them after the app's own writes.
- Fresh **Board Config Values** stay authoritative while the **Board Session** continuously owns the link: a **Board** accepts one BLE connection at a time, so config changes only through the app's own writes while connected.
- Only fresh **Board Config Values** carry the raw config bytes and package signature that may base a config write; **Last Known Board Config Values** are read-side truth only.
- **Last Known Board Config Values** are scoped per **Board** and **Tune Compatibility**, kept while a **Board Link** is outdated, and cleared everywhere when link integrity is mismatched.
- A **VESC-Relative Alert Rule** resolves from **Last Known Board Config Values** immediately when a **Board Session** starts and follows fresh values automatically when they arrive; it never materializes the referenced config number into the rule.
- The first **VESC-Relative Alert Rule** is opt-in Duty feedback based on `tiltback_duty`; matching is off by default, and the selected Safe, Normal, or Minimal level determines its lead below the VESC threshold.
- A fresh read differing from **Last Known Board Config Values** creates or replaces that Board's pending **Board Config Change Notice** unless Vescape made the change itself; every changed field is included except boot-calibrated FOC offsets (`foc_offsets_current[0..2]`, `foc_offsets_voltage[0..2]`, `foc_offsets_voltage_undriven[0..2]`), the light switches (`leds.on`, `leds.headlights_on`), and fields ignored per **Board**. The new state is also recorded as a **Board Config Revision**, which ignores nothing but the FOC offsets and those light switches.
- Only the active **Board** presents its pending **Board Config Change Notice**; dismissing its modal by any route removes the notice.
- A **Config Changeset** is validated whole against the **Board Config Schema**, what the wire can carry, and **Field Overlay** hard limits; one invalid field rejects all of it.
- A **Board Config Revision** records only a state read back from the **Board**; a revert writes a new **Config Changeset** and adds a revision instead of editing history.
- A **Board**'s tune fields are its **Board Config Schema**'s Tune, Tune Modifiers and ATR groups; a **Tune Profile** reaches the board as a **Config Changeset**.
- A **Board Firmware Identity** may be rediscovered during a **Board Session**; any mismatch creates a **Stale Board Link**.
- A **Stale Board Link** does not end a working **Board Session**, but only telemetry remains trusted until a fresh **Board Probe** replaces the link.
- A **Stale Board Link** is latched for the current **Board Session** and is not persisted across app restarts.
- A **Firmware-Dependent Command** requires a trusted **Board Link**.
- A **Board Session** uses the stored **Board Link** and is not established for a Board without one.
- A **Board Probe** can resolve a **Board Transport** before a **Board** is created.
- A **Board Session** owns one live BLE connection to a **Board**; only Telemetry Samples received during the active session count toward live state and Ride Recording.
- A **Ride Recording** belongs to exactly one **Board**; explicitly attempting to connect a different Board ends the previous **Board Session** and **Ride Recording**, even if the new connection fails.
- A **Board** produces **Telemetry Samples** while connected.
- **Telemetry Stale** describes missing live data and is distinct from a **Stale Board Link**.
- A **Board Session** may produce a **Live BMS Series** when its **Board Link** includes BMS capability; native retains it continuously in the recent live-telemetry window (`liveHistoryLimit`) but pushes it across the bridge to JS only while the battery-detail view is focused. It is ephemeral, never persisted, and never written to **Ride Recording**. The cell **spread** scalar shown in main telemetry is not the series: it derives from the latest smart-BMS frame on the `onBms` pipe (~4Hz, always flowing), separate from the 30Hz telemetry frame.
- A **Metric Sanitizer** may create **Metric Exclusions** for values derived from **Telemetry Samples** while preserving the original samples and current live board readout.
- A **Metric Exclusion** belongs to one **Telemetry Sample** and one metric.
- A **GPS Fix** may be associated with live map state; GPS fixes produced during a **Ride Recording** are kept in its **Ride Track** whether or not a **Telemetry Sample** was captured at the same moment.
- A **GPS Power Mode** is resolved by native alone and belongs to no **Board Session**: a session raises demand but does not own the monitor, and `off` is a normal resting state rather than a fault.
- A **Ride Dropout Grace** belongs to one **Board Session** and starts at each **Board Link** loss; a board-ready ends it, and its expiry lowers **GPS Power Mode** without ending the **Ride Recording**.
- A **Ride Track** belongs to one **Ride Recording** and is independent of its **Telemetry Samples**: either stream may have gaps the other does not.
- A **Map Point** is placed by a signed-in **Vescape Account** on the live map and does not belong to **Ride Recording** or **Ride History**; the server owns it, and the app reads the ones near the camera without keeping a durable copy.
- A **Map Point Reaction** belongs to one **Vescape Account** and one **Map Point**; the server derives the score from its reaction rows.
- A **Direction Point** is one rider's private navigation target, is never a **Map Point**, and stays on the phone so **Public Ride** presence can share it.
- A **Navigation** belongs to exactly one **Direction Point**: setting a Direction Point creates it and clearing one ends it, so a rider never has more than one Navigation.
- A **Navigation** is produced under one **Navigation Profile** and keeps it: choosing a different profile does not redraw the existing path, it produces a new Navigation in its place.
- A **Navigation** outlives the app process and any single **Ride Recording**: a rider who restarts, crashes, or starts riding another day finds the same Direction Point and the same path waiting.
- A **Navigation** is automatically recalculated beyond the configured path-deviation threshold, to the same **Direction Point** under the selected **Navigation Profile**. Automatic requests do not overlap and wait 30 seconds after completion before retrying; a failure retains the usable path.
- **Route Progress** belongs to exactly one **Navigation** and attaches to the nearest point on it unconditionally: nearest-point selection uses no progress history or heading matching. Nearby legs and river detours can therefore select another leg or understate deviation; this limitation is accepted for rider testing.
- **Route Progress** measures what is left along the path rather than the straight line to the **Direction Point**, and its bearing points at an aim point ahead on the path rather than at the target, so it follows the ways the path follows. Once the nearest point is the path's end, as for a rider who rode past the Direction Point, nothing is left along the path: what is left is the straight line from the rider to that end, and the bearing points at it.
- A **Map Camera Controller** may frame **Live State**, **Ride History**, **GPS Fixes**, or **Map Points**, but does not own those domain objects.
- A **Map Camera Intent** is interpreted by the **Map Camera Controller**; outside components request camera behavior instead of mutating the map camera directly.
- A **History Camera Refinement** belongs to one selected **Ride Recording** in **Ride History** and is ignored if the selected ride changes or the rider manually browses the map.
- A **Map Camera Profile** belongs to the **Map Camera Controller** and keeps pitch zoom-derived, including removing map tilt at far zoom levels.
- A **Map Camera Profile** for compass follow preserves live follow during zoom-only gestures near the followed GPS fix, matching GPS-heading follow behavior.
- A **Map Camera Profile** for compass follow is applied only after a real compass heading is available; heading zero is not used as a placeholder for compass readiness.
- A style reload is treated as a **Map Camera Intent** that preserves the current manual camera snapshot or recomputes the active logical target without resetting heading or pitch.
- A weather view uses a **Map Camera Profile** rather than a direct zoom change; it keeps the current map center while applying a weather overview zoom and low or flat pitch.
- A **Map Camera Controller** uses **App Settings** such as map style, **Map Orientation Mode**, and perspective mode, but those settings remain durable preferences outside the controller.
- A **Privacy Zone** limits what **Ride Recording** data is retained without changing **Live State**.
- A **Ride Recording** with explicit recording boundaries contributes at most one entry to **Ride History**; data gaps do not split it, and a new recording after an explicit stop is a separate entry.
- A **Moving Window** belongs to one **Ride Recording** and spans movement evidenced by **Telemetry Samples** or **Ride Track**; a Ride Recording without one is excluded from **Ride History**.
- A gap in both streams remains inside the **Moving Window**, and counts toward Time, when movement is evidenced on both sides within the same **Ride Recording**.
- A **Ride History Marker** belongs to **Ride History** and may explain where a **Ride Recording** lost or regained board data.
- An **Idle Pause** belongs to one **Ride Recording**, begins on the first disengaged Refloat **Telemetry Sample**, keeps the **Board Session** live at a reduced poll rate, and produces a **Ride History Marker**; its sample gap stays inside the **Moving Window** (and counts toward ride time) when it occurs between two moving spans.
- A **Favorite** is a durable time range over **Ride History**; its telemetry is pinned against deletion, and a deleted ride leaves its favorited sub-ranges intact.
- **Favorite Media** belongs to one **Favorite**, is copied into app storage, and is placed from a nearby recording-backed **GPS Fix** by capture time.
- A **Tune Snapshot** belongs to the currently connected **Board** and is read-only.
- A **Tune Profile** belongs to a **Board** and stores semantic field values independently of firmware schema.
- A **Tune Profile** also belongs to one **Tune Compatibility**; profiles from other Refloat major/minor versions are retained but not used for the current board state.
- **Tune Compatibility** ignores Refloat patch versions, suffixes, or fork labels, while **Board Firmware Identity** keeps the exact reported version for link integrity.
- When no **Tune Profile** exists yet for a **Board** and **Tune Compatibility**, native seeds a default `Main` **Tune Profile** when fresh **Board Config Values** are read and saved (with an offline fallback from **Last Known Board Config Values** for pre-existing boards).
- Offline tune editing may use the saved **Board Link** to choose the active **Tune Compatibility**, but board tune reads and writes require trusted link integrity.
- A **Tune Preview** derives an idealized board-angle response from one **Tune Profile** and never predicts whether the **Board** can physically achieve it.
- A **Pitch Input** adds pitch error over time without directly commanding speed or motor power.
- A **Posi Sensor** setting belongs to a **Tune Profile** when the board firmware exposes that Refloat field.
- One current **Legal Policy** is selected automatically from the first resolvable GPS Fix, changes only on explicit refresh, and applies to every Board without per-Board snapshots.
- **Legal Mode** belongs to one **Board**, requires a resolved **Legal Policy** plus a live **Board Session** with trusted link integrity to enable, and remains enabled until explicitly disabled.
- **Legal Mode** can always be disabled, even when its Board is disconnected or no **Legal Policy** is available.
- A **Legal Warning Speed** is lower than its **Legal Speed Limit**; **Legal Road Status** may warn without removing Legal Mode.
- A **Board Move** requires a live **Board Session** but must not be treated as riding.
- **Board Move**, light controls, tune writes, and quick tune controls are **Firmware-Dependent Commands**.
- A **Board Warning** belongs to one **Board** and one problem kind; re-detection updates the existing warning instead of creating another.
- A **Board Warning** is detected natively: config-scoped detectors run once per **Board Session** after a passing **Link Integrity Check** (and after tune writes), telemetry-scoped detectors run continuously on live BMS/telemetry data.
- A **Board Warning** outlives the **Board Session** and app restarts; it clears automatically only when its detector re-evaluated with real data and the condition was gone, or when the rider clears it manually: a still-true condition re-fires it.
- A **Board Warning** firing for the first time in a **Board Session** also records one **Diagnostic Event**.
- A **Board Warning** is not an **Alert Rule** (app-authored, not rider-authored) and produces no riding feedback; it is passive display only.
- A **Board Warning** detector can be replayed offline against a **Debug Recording**'s BLE frames; a committed clean Debug Recording guards against false positives.
- A **Board** may have zero or more **VESC Fault Occurrences** whether or not Ride Recording is enabled.
- A **VESC Fault Occurrence** belongs to its **Board**, never to Ride History, and is not deleted or aggregated as part of telemetry history; removing that Board from active use does not delete its occurrences or captures.
- A **VESC Fault Occurrence** is firmware-authored; a **Board Warning** is app-detected, and a **Diagnostic Event** describes app-observed failures.
- Undismissed **VESC Fault Occurrences** drive their own indicator and their own sheet, separate from **Board Warnings**: separate feature, separate read model, separate persistence model.
- Dismissing a **VESC Fault Occurrence** only removes that individual occurrence from the fault indicator. Its occurrence and capture remain durable, and a later activation of the same code begins undismissed.
- Disabling **VESC Fault Collection** leaves existing occurrences and captures readable and dismissible. Re-enabling it resumes live collection. Manual Controller Fault Log reads remain available either way.
- A live **VESC Fault Occurrence** begins when the active VESC fault changes from none or from another code; repeated observations of the same active code remain one occurrence until the code clears or changes.
- A direct change from one active fault code to another closes the first occurrence and opens the second. Each occurrence owns its own **VESC Fault Capture**.
- Losing the **Board Session** while a **VESC Fault Occurrence** is active does not prove that it cleared or reactivated; continuity remains unresolved until later controller evidence distinguishes another activation.
- A **VESC Fault Capture** copies up to five seconds of recent decoded Board samples once, when the live occurrence opens. It never waits for future samples or for the fault to clear.
- A **VESC Fault Capture** is independent of Ride Recording and Ride History sampling.
- A **VESC Fault Capture** contains no **GPS Fix**; a read side may correlate a timed occurrence with existing Ride History without copying or owning its location.
- A **Controller Fault Log** reads once per fault-drawer opening, connected-and-stopped only, and returns raw console text to the rider. It creates no occurrence, warning, capture, baseline, audit, or durable register evidence.
- An **Alert Rule** evaluates against live **Telemetry Samples**.
- A **One-Shot** or **Repeating Alert Rule** announces only while fired and needs an **Alert Re-Arm** before it can announce again; a **Geiger Alert Rule** has neither, its cadence follows **Alert Range Depth**.
- An **Alert Rule** belongs to one **Board**; the alert engine evaluates only the connected **Board**'s rules, and deleting a **Board** deletes its rules.
- Deleting a **Board** leaves a **Board Tombstone**: its configuration goes, its **Ride History** and **Tune Profiles** stay, and the row stays resolvable by id so history can still name it (ADR 0028).
- Every durable record that belongs to a **Board** identifies it by **Board** id, never by BLE identifier. The BLE address survives in exactly one place, the **Board Link**'s `ble_id`, where it is a reachability detail of that Board and not a key anything else joins on (ADR 0028).
- **Ride History** resolves the **Board** name by lookup rather than reading a copy stored at capture time, so renaming a **Board** relabels its whole history (ADR 0028).
- An **Alert Preset** is one **Alert Rule** row per metric that native expands into zero or more rules from the preset definition; it is never copied into rows, and it coexists with the rider's own **Alert Rules** for that metric.
- A speed **Alert Preset** resolves its km/h thresholds from **Board Top Speed** at expansion, so a changed **Board Top Speed** applies on the next rule load.
- An **Alert Message Template** belongs to one **Alert Rule**.
- A **Watch Mirror** receives **Watch Frames** from the phone and can send rider commands and its own awake state back; in mirror mode it is not a **Board**, a **Board Session**, or a source of **Telemetry Samples**. Only **Standalone Watch** mode runs a wrist-owned **Board Session** and offloads **Watch Ride Batches** to the phone (ADR 0066).
- A **Watch Frame** is derived from **Live State** and is pushed whenever the phone feeds an awake **Watch Mirror**, with or without a **Board Session**; without one its Board readings are empty.
- A **Ride Together Frame** carries nearby public riders to an awake **Watch Mirror**.
- A **Watch Mirror** shows nearby public riders independently of Board telemetry.
- An **App Setting** affects app behavior and is not part of a **Tune Profile** or **Board** identity.
- A **Release Policy** may issue an **Update Warning**, impose an **Online Block**, or impose an **App Block** for affected app versions.
- An **Update Warning** does not change local or online capability availability.
- An **Online Block** denies every **Online Capability** while preserving local app capabilities.
- An **App Block** also denies every **Online Capability**, but does not end an already-running **Board Session** or **Ride Recording**.
- A **Community Message** never changes whether an **Online Capability** is available.
- A **Public Ride** is an **Online Capability**; a **Board Session**, **Ride Recording**, **Ride History**, and tuning are not.
- A **Diagnostic Event** may describe failures around a **Board**, **Live State**, **Telemetry Sample**, **Ride Recording**, or **Tune Profile** workflow.
- A **Vescape Account** is independent of a **Rider** and may enable optional online services such as sync or paid entitlements, but is not required to use local Boards, Ride Recording, Ride History, or tuning.
- A **Device Token** belongs to one phone installation and one **Vescape Account**; revoking or clearing it stops native sync without deleting local data.
- Each synced table has at most one **Sync Cursor**, except `sync_actions`, which has one per **Sync Tier**; cursors and **Sync Actions** belong to the active **Sync Binding** and reset together when the binding changes or the database is replaced.
- Deleting a **Vescape Account** permanently removes server-owned account data (including Clerk identity, **Rider Profile** (freeing the nick), Friends, **Rider Month Stats**, synced ride data, stored **Public Rides**, **Crew Ride** participation (recomputing affected Crew Rides for surviving riders), and authored **Map Points** and **Map Point Reactions**) while leaving phone-owned local data untouched.
- A **Rider Presence** belongs to one **Rider** during a **Public Ride**, derives location from a **GPS Fix** and optional speed, **Battery SoC Estimate** and temperatures from a live **Board Session**, and is not produced while the Rider is inside a **Privacy Zone**.

## Example Dialogue

> **Dev:** "If GPS is active but no board is connected, should that create a Ride Recording?"
> **Domain expert:** "No. Standalone GPS can update the live map, but a Ride Recording requires board telemetry from a connected Board."

> **Dev:** "If the board's tune changed outside the app, what happens when the user connects?"
> **Domain expert:** "The app reads a Tune Snapshot and compares it against the Tune Profile. Changed fields show old and new values with per-field revert. User decides: accept board values into the profile, or push the profile to the board."

> **Dev:** "Can I edit a Tune Profile without a connected board?"
> **Domain expert:** "Yes. Editing and saving is local. Pushing to a board requires a live connection: the app must read the full config blob first to preserve unknown fields."

> **Dev:** "Does someone need to sign in before connecting a Board or recording a ride?"
> **Domain expert:** "No. A Vescape Account is optional; local board and ride features remain available offline."

> **Dev:** "If an Online Block applies to this app version, does the rider lose access to their Board?"
> **Domain expert:** "No. Only Online Capabilities such as Public Ride are unavailable; local Board and ride capabilities remain available. An exceptional App Block may hide normal app UI, but it still does not end already-running Board work."

> **Dev:** "If a VESC fault occurs while Ride Recording is disabled, should it disappear with Ride History?"
> **Domain expert:** "No. A VESC Fault Occurrence belongs to the Board and remains available independently of ride recording and history."

## Flagged Ambiguities

- "device" may mean the phone BLE peripheral, the saved app board, or the motor controller; resolved term: use **Board** for the saved rideable device.
- "scan" may mean BLE discovery or telemetry validation; resolved term: use **Board Probe** for the pre-save telemetry check after selecting a BLE peripheral. UI copy says "linking" for this; code/domain keep "Board Probe".
- "paired" may mean a selected BLE peripheral or a Board that is ready to connect; resolved term: use **Board Link** for the saved, probed reachability details.
- `bleId` without a **Board Transport** is an invalid partial **Board Link**; resolved: save the whole **Board Link** or none of it.
- "firmware mismatch" may sound like a failed connection; resolved term: use **Stale Board Link** when telemetry still works but saved probe facts need re-linking.
- "board hardware or firmware changed" is rider-facing copy for a **Stale Board Link**.
- "board link needs update" is rider-facing copy for an outdated **Board Link Version**.
- "stale" may mean missing telemetry or mismatched link facts; resolved terms: use **Telemetry Stale** for missing samples and **Stale Board Link** for a link integrity mismatch. Code may call the latter `mismatched`.
- "Refloat version" may mean firmware version, package version, or tune schema version; resolved term: use **Board Firmware Identity** for probe-confirmed controller identity, with Refloat package version as one possible detail.
- "fw version" is too vague for rider-facing language; resolved terms: use VESC firmware version for VESC identity and Refloat package version for Refloat identity.
- "session" may mean a BLE connection, raw debug capture, or persisted ride; resolved terms: use **Board Session** for the live BLE connection lifecycle and **Ride Recording** for the persisted ride capture. Avoid bare "session".
- "error" may mean crash, handled failure, UI message, or diagnostic clue; resolved term: use **Diagnostic Event** for app-observed abnormal conditions worth reviewing.
- "telemetry marker" names the storage table, but map-visible history annotations are **Ride History Markers**.
- "point" may mean a GPS coordinate, route coordinate, history annotation, or user-authored map location; resolved term: use **Map Point** for user-authored map locations.
- "map manager" may mean camera orchestration, map style selection, layer visibility, or map data ownership; resolved term: use **Map Camera Controller** for camera orchestration only.
- "camera command" and direct method-style names obscure who chooses the final camera; resolved term: use **Map Camera Intent** for requests handled by the **Map Camera Controller**.
- "route correction" sounds like changing Ride History data; resolved term: use **History Camera Refinement** for camera-only retargeting from approximate to exact ride framing.
- "tilt setting" is too narrow because pitch depends on zoom, heading, padding, and view intent; resolved term: use **Map Camera Profile**.
- "filter" may mean dropping samples, smoothing charts, or excluding implausible values from metrics; resolved term: use **Metric Sanitizer** for metric exclusion that preserves original samples.
- "save area" or "safe area" may mean a privacy boundary around home or work; resolved term: use **Privacy Zone**.
- "navigation mode" may mean how the map camera is oriented or guidance toward a destination; resolved term: use **Map Orientation Mode** for camera orientation and reserve "navigation" for destination guidance.
- "smoother" is avoided in the raw-telemetry layer (see **Metric Sanitizer**) but is legitimate for the **Battery SoC Estimate**, a processed derived value that smooths the percentage only, never the raw voltage **Telemetry Sample**.
- "BMS telemetry" may mean live smart-BMS cell values or a durable battery-health archive; resolved: use **Live BMS Series** for the ephemeral in-memory cell-voltage window (retained by `liveHistoryLimit`, never persisted), distinct from scalar **Telemetry Samples**. No durable BMS/battery-health store exists; if one is ever added it needs its own term and a rest-normalized capture trigger.
- "pause" may mean stopping the **Board Session** versus temporarily halting sample persistence; resolved: **Idle Pause** halts both **Telemetry Sample** and **Ride Track** persistence: the **Board Session** stays connected and live at a reduced poll rate.
- Use **Ride Recording** for private local captures, **Public Ride** for live account sharing, and **Crew Ride** for the server-derived together result.
- "presence" / "location share" may mean a one-off map dot or the live group feed; resolved term: use **Rider Presence** for what a **Rider** shares into a **Public Ride**.
- A **Rider** is a **Vescape Account** with a nick; device credentials authenticate its current phone.
- "force update" was used to mean both denying server compatibility and locking app UI; resolved terms: use **Online Block** for denying **Online Capabilities** and **App Block** for the exceptional update-only UI state.
- "version warning" was used for both an update prompt and denial of server features; resolved terms: use **Update Warning** for the non-blocking prompt and **Online Block** when **Online Capabilities** are denied.
- "message" may mean version compatibility or general communication; resolved: compatibility belongs to the **Release Policy**, while a **Community Message** never changes capability availability.
- "posi switch" and "dual switch" refer to **Posi Sensor** mode in rider language; the firmware field name is an implementation detail.
- "move board" may mean **Remote Tilt** or motor movement while disengaged; resolved term: use **Board Move** for deliberate app-driven movement of a disengaged Board.
