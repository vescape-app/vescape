# Telemetry Alerts

JS layer may be suspended during a ride. Alerts are evaluated natively so they fire regardless.

## Data flow

```
JS sends preset intent / custom Alert Rule CRUD / Legal Mode intent → native transaction → native reloads rules
CoreForegroundService: each BLE packet → evaluateAlerts() → SoundPool/TextToSpeech + Vibrator
Fired alerts embedded in that packet's telemetry map → visible in recentTelemetry
```

No separate event. No JS-side audio. Native storage is the source of truth.

## Speed-scaled volume

By default, native alert and voice playback scales software gain (`0.0–1.0`) with current ride
speed (`abs(speed)` from the active **Board Session** telemetry) without changing system or
Bluetooth hardware volume:

- **Settings**: `speedScaledVolumeEnabled` (default `true`), `speedScaledVolumeMinPercent`
  (`10–90%`, default `40%`), `speedScaledVolumeMinSpeedKmh` (`0–50 km/h`, default `10`), and
  `speedScaledVolumeMaxSpeedKmh` (`0–50 km/h`, default `35`). Stored in `km/h` and displayed in
  **Rider Units** in **Sounds** settings (`SoundsSettingsScreen`) with a live volume-vs-speed curve
  and sliders.
- **Curve**: Linear ramp from `minPercent / 100` at or below `minSpeedKmh` up to `1.0` at or above
  `maxSpeedKmh`. When not in an active session (`goIdle()` clears cached speed) or speed is
  unavailable, plays at the quiet `minPercent / 100` floor so connect/app cues stay quiet when not
  riding. Plays at `1.0` when disabled.
- **Coverage**: Applies to all native audio, Alert Rules, Geiger Alert Rule ticks and live-updated
  sustained loops, Voice Pack speech, custom TTS, and Announcement Queue items (iOS per-node
  `AVAudioPlayerNode.volume` + `AVSpeechUtterance.volume`; Android `SoundPool`, `MediaPlayer`,
  `AudioTrack.setVolume`, and `TextToSpeech.Engine.KEY_PARAM_VOLUME`). Settings sound previews
  always bypass speed scaling and play at `1.0`.

## Sound effects

The app-wide **Sound effects** setting (`soundPack`, default `arc`) picks one built-in effects
pack: Arc, Pulse, or HEV. The selected pack supplies every sound native plays: app cues,
the severity sounds of alert rules and speech, and geiger ticks (see
[Built-in packs](#built-in-packs)). A saved
id that is unknown or retired (`retro`, `simple`) reads as Arc; a saved `clean` reads as Pulse. Settings previews the selected pack's slots: its
cues and its Positive/Info/Warning/Critical sounds.

Every effects pack fills four required sound slots, `severity.positive|info|warning|critical`.
`positive` exists only for app cues: it is not an alert severity, so alert rules, `alert(<count>):`
and `tts(…)` stay info/warning/critical. App cues with an optional slot of their own fall back to a
required slot when the pack leaves theirs out:

| App cue            | Slot                       | Missing ⇒ |
| ------------------ | -------------------------- | --------- |
| Connect            | `cue.on`                   | positive  |
| Disconnect         | `cue.off`                  | warning   |
| Ride end           | `cue.ride.end`             | info      |
| New Public Ride    | `cue.rideTogether.created` | positive  |
| Joined Public Ride | `cue.rideTogether.joined`  | positive  |

The other app cues have no slot and always play a fixed severity sound: Ready ⇒ positive, Error ⇒
critical, Rider joined ⇒ info, Rider left ⇒ warning, Public Ride lost ⇒ warning, Public Ride
restored ⇒ positive. Their voice lines are unchanged and still speak at Voice detail Full. The app
never plays Ride end: the ride dropout grace expiring is not a reliable ride end (a failed connect
or a parked board losing its link expires it too), so its sound and voice lines stay in the packs
unused.

### My sounds and overrides

**My sounds** is the rider's library of named sounds: add (import), rename, delete, preview. Imports
accept decodable WAV, M4A or MP3 (recognized by the file header) up to 2 MB and 15 seconds; the document picker source is copied, so its URI is
never used for later playback. Native owns the store (`MySounds.kt`, `MySounds.swift`):
`custom-app-sounds/my-sounds.json` (`{ sounds: [{id, name}], overrides: {slot: id} }`) plus one
`<id>.<wav|m4a|mp3>` per sound.

**Overrides** are a fixed list of slots, each optionally set to a My sound that wins over the
effects pack: `severity.positive` (app cues), the `severity.info|warning|critical` sounds (alert
rules, app cues, and the sound before TTS speech), `cue.on`, `cue.off`, `cue.rideTogether.created`,
and `cue.rideTogether.joined`. Clearing one returns the slot to the pack. Native drops stored overrides
for slots that are no longer in the list. Ride end and geiger ticks are not overridable. Deleting a sound
clears its overrides.

Optional cue slots resolve at lookup: the slot's own override, else the pack's clip, else (when the
pack leaves the slot out) the same lookup for its fallback slot. So a Positive, Info, or Warning
override also covers the cues that fall back to it, e.g. Connect in a pack without `cue.on` plays
the Positive override.

Custom rules can pick any My sound: `alert(<count>):my:<id>` for single rules, `geiger:my:<id>` for
range rules. A sound that is gone or fails to decode falls back to the parsed pack slot (`warning`
or `soft`), never silence. Previews and alert tests resolve the same way. One-shot My sounds play whole (Android
MediaPlayer, iOS the alert engine); a geiger tick plays from the low-latency pool, which on Android
caps a decoded clip near 1 MB (about 6 s of 44.1 kHz stereo).

The custom app sound packs My sounds replaced (`custom-app-sounds/packs.json`) migrate on first
read: every assigned cue becomes a My sound named `<pack> <cue>`, reusing its file. On the next
settings read, the pack the `soundPack` setting still named becomes overrides for its cues and the
setting resolves to Arc; the other packs' sounds stay plain library entries.

Database backups include the manifest and audio files under `custom-app-sounds/`. Android copies the
files and manifest under the store lock before writing the archive. Restore retains the previous
database and sound files until both have installed; a failed sound install rolls both back.
Restoring an older backup without these entries clears My sounds; one carrying `packs.json`
migrates as above. A restored sound whose file is absent is dropped with its overrides.

## Voice

Speech comes from a second app-wide choice next to Sound effects:

- **Voice** (`voice` setting: `matching`, `nova`, `radio`, `nicole`; default `matching`; a saved `clean` or `hev` reads as `nova` or `radio`): whole-sentence lines
  per message key plus value clips. Unset (`matching`) plays the voice the effects pack's `pack.json`
  names (HEV → Radio; Arc, Pulse → Nova); Settings shows that voice as selected, with no
  separate Matching option. Picking an effects pack resets Voice to `matching`, so it always
  switches to that pack's voice. Picking a voice or voice detail previews it.
- - **Voice detail** (the selector under Voice; `voiceLevel`: `off`, `minimal`, `standard`, `full`; default `standard`) sets
    what speaks and how much. Off plays effects only for presets. Minimal and Standard speak preset
    alerts: Minimal the shortest wording ("Motor… 95 degrees"), Standard with severity ("Motor
    overheating… 95 degrees"). Full speaks Standard's lines with more variety and an occasional
    ending, and also speaks app cues and Public Ride events: the cue's effect, then its voice line
    (`on` → `boardConnection.connected`, `off` → `boardConnection.lost`, `ready` →
    `boardConnection.ready`, `error` → `system.error`, `ride.end`, and each `rideTogether.*` cue under
    its own key). Off, Minimal and Standard play their effect only, except safety cues (Rider Signal
    `rideTogether.signal.*` and Ride Hazard `rideTogether.hazard.*`): they speak at Minimal and Standard
    too, so a group hears who sent what. Settings previews of a pack's cues never speak. Custom rules
    speak whatever the level, with its wording (Off reads as Standard).
- **Public Ride cues**, all native from `RideTogetherObserver`: `rideTogether.created` (a new ride the
  rider created, or one within the 40 km nearby radius of the latest GPS position), `rideTogether.joined` (the rider joined),
  `rideTogether.riderJoined` (a Rider id not seen before in the joined ride), `rideTogether.riderLeft`
  (another Rider who was live in the previous roster left it: a manual leave, or an Android Exit),
  `rideTogether.lost` (the joined ride's relay socket has been down for 15 s), `rideTogether.restored`
  (rejoined after a `lost`). A Rider whose link drops stays in the roster as away, so going away
  or coming back plays nothing, and an away Rider leaving the roster (the relay drops them after
  30 min away, or their late `leave` arrives) plays nothing either. Several Riders leaving in one
  roster play one `riderLeft` when at least one of them was live. Exit from the Android
  notification or the back button (and swiping the app away) sends `leave` before closing the
  socket when the rider is in a ride and connected, so the others hear them leave; with the socket
  down nothing is sent and the relay's away expiry removes them. No other stop sends `leave`, and
  iOS has no Exit. The seen ids are kept per joined ride: the first roster after
  joining seeds them silently, and leaving, joining another ride, stopping, an online block or the
  ride ending clears them. A rejoin within the 15 s plays neither `lost` nor `restored`, a longer
  outage plays one `lost`, and the first roster after our own rejoin only catches up, so our
  reconnect never plays peer cues. Leaving, stopping, an online block or the ride ending cancels
  a pending `lost`. The decisions live in `RideTogetherObserver` (`.kt`, `.swift`). All are gated by
  the app sounds switch (`connectionSoundsEnabled`) except safety cues.
- **Rider Signal cues** `rideTogether.signal.<kind>` (`serious` ⇒ critical; `battery`,
  `tire`, `overheat`, `board`, `minor` ⇒ warning; `down`, `wait`, `break` ⇒ info) play when
  the relay first delivers another Rider's active signal. Repeated deliveries of the same
  `startedAt` stay silent through reconnects. On explicit clear, the relay identifies the cleared
  signal by its `startedAt` so riders who saw it hear `rideTogether.signal.ok` (positive). A sender
  hears `rideTogether.signal.sent` (info) when the relay echoes their new signal, and
  `rideTogether.signal.cleared` (positive) when the echo removes it before expiry. These safety cues
  play independently of the connection sounds switch. They play the effect at Voice Off and
  add speech at Minimal, Standard and Full.
- **Ride Hazard cues** `rideTogether.hazard.<kind>` (`water`, `terrain`, `obstacle`, `police` ⇒ warning)
  never play when another Rider marks the hazard. Each phone plays one once, from its own GPS fixes
  (`RideHazardCues`, `.kt`, `.swift`), the first time it comes within 30 m of the pin while closing
  in (the distance shrank by 2 m or more since the previous fix, so jitter while standing next to
  it stays silent): about 5 s ahead at 20 km/h. The nearest of several cues first. The rider's own
  hazard never cues; a replaced hazard (new `startedAt`) is a new pin. Same safety gates as Rider
  Signal cues.

A `voice(<severity>):<key>:<value>` sound plays the effects pack's `severity.<severity>` sound
once, then the voice line, starting once the sound has finished, or 1.5 s after it starts if it runs longer (the same timing as TTS). Native
joins the line's `start` clip, its value clips in order, and the `end` clip into one PCM buffer
(`VoicePacks.kt`, `VoicePacks.swift`) and plays it: Android through a static `AudioTrack` on the
selected alarm/media stream, iOS through the player's `AVAudioEngine`. Leading encoder priming and
silence (at most 2048 frames) is trimmed from each clip before joining. Line clips of the selected
voice are decoded in the background when sound settings apply; value clips decode on first use and
stay cached.

- **Key**: from the sound string, else from the rule's metric (`battery` → `battery`, `motor-temp` →
  `motorTemp`, `controller-temp` → `controllerTemp`, `speed`, `duty` → `dutyCycle`). No key: severity sound only.
- **Value**: from the sound string, else the metric's current reading, so a repeat says where it is now. Battery speaks a
  percent, so a battery rule without a battery percent speaks no value. Speed is km/h, read in mph
  under the `mi` distance unit. Degrees are °C, converted
  to °F under the `fahrenheit` temperature unit (`temperatureUnit`) before rounding to the nearest clip (degree clips say only
  "degrees", −30…300). A missing value clip is skipped.
- **Multi-value lines**: a `VoiceAnnouncement` carries an ordered list of `VoiceValue(type, value)`;
  the type travels with each value, so one line can say "Rain" + "in two and a half hours" +
  "thirty percent". Alerts from a sound string carry one value, typed by the key (`voiceKeys` in
  `catalog.json`). The voice layer plays the exact clip of each value or skips it when the pack has
  none; the rest of the line still plays. Mapping a raw number onto the declared clip set is the
  caller's job. The joined buffer plays as one item, so its completion fires once after the last
  clip (or once on interrupt).
- **Line**: Minimal reads the generic `<key>` only; Standard and Full read `<key>.<severity>`, else
  `<key>`; no line plays the severity sound only (never silence). The level then picks the phrases:
  Minimal `minimal` (else `start`), Standard `start`, Full `full.rare` at `full.rareChance` (if set,
  skipping `full.end`), else `full.start` (else `start`) and then one
  of `full.end` at `full.endChance` (default 1). Only Full ever adds an ending or plays rare lines. Variants are picked
  at random; the same `start` never repeats twice in a row for a key, severity and level. The pick for the next announcement of a line is made and joined in the
  background right after each one plays, so variety adds no latency.

**Presets** (battery, motor and controller temperature) expand into `voice(<severity>):<key>`
points; severity is the point's rank in its ladder: last (most severe) `critical`, first `info`,
the rest `warning`, and a one-point ladder is `critical`.

**Custom rules** on battery (with a battery config) and temperature default to `voice(<severity>):`
on the Message tab. Its **TTS** switch turns on the text template (`tts(<severity>):<text>`).
Other metrics have no voice lines: TTS is forced on and the switch is hidden. Preview plays the
severity sound and the voice line with the threshold as value, or the TTS text. Custom rules use
the Voice pack and the Voice detail's wording.

Presets play the app-wide effects and voice packs; there is no per-preset pack choice.

### Built-in packs

The voice picker offers Nova, Radio, and Nicole. Nicole uses Kokoro `af_nicole` with
playful Full-level lines, including occasional battery and temperature remarks. She is
selected manually; no effects pack selects her through Matching, and defaults stay unchanged.
Her Standard lines use factual wording; interjections and personal remarks belong to Full.
The Sounds settings voice and detail previews play each voice's `voice.intro` line at the active
detail level (Off plays an alert sound only).

Packs are committed under `shared/alerts/packs/`: effects packs are made by hand in a DAW (slots,
format, `pack.json`, adding a pack, and the HEV/Pulse sox recipes are in
[`scripts/alert-packs/EFFECTS.md`](../scripts/alert-packs/EFFECTS.md)); voice packs are generated. `bun run copy:shared` copies the
effects and voice packs, keeping their `<pack>/pack.json` layout, to Android `assets/alert-packs/` and to
`modules/vescape-core/ios/alert-packs/`, which the podspec bundles as a folder in
`VescapeCoreAssets.bundle`. Native reads each `pack.json` and decodes every slot of every effects
pack at player start (`EffectsPacks.kt`, `EffectsPacks.swift`); voice packs are copied the same
way and decoded per clip (see [Voice](#voice)).

```text
scripts/alert-packs/
  EFFECTS.md            effects pack slots, format, and sox recipes (hand-made, not generated)
  catalog.json          voice keys + value type, clip set per value type
  voice-<id>.json       Kokoro voice + speed, sox voice fx chain, unit words, lines per key
  generate.ts           voice manifests → packs;  kokoro.py  TTS helper;  packs.ts  shared checks
shared/alerts/packs/
  effects-<id>/pack.json + <slot>.m4a            severity.*, optional cue.*, geiger.*
  voice-<id>/pack.json + lines/<key>.<start|end>.<i>.m4a + values/<type>/<n>.m4a
```

- **Kokoro helper**: `kokoro.py` patches `mlx_audio`'s `interpolate`, which sizes outputs as
  `ceil(width / 300)` and overshoots on exact multiples (`ceil(240.00000000000003) == 241`), killing
  Kokoro with a broadcast error; the patch snaps near-integers before the ceil.
- **Effect slots**: required `severity.positive` (a short rising two- or three-note chime),
  `severity.info|warning|critical` (HEV/Pulse: 1/2/3 beeps; Arc: recorded effects with a reverb tail), and `geiger.soft|mid|hard`; optional `cue.on`, `cue.off`, `cue.ride.end`,
  `cue.rideTogether.created|joined`, each falling back as in [Sound effects](#sound-effects). All three
  built-in packs fill every optional slot today.
  Effects packs never contain voice; `pack.json` names the matching voice pack.
- **Voice keys**: `battery` (percent), `motorTemp`, `controllerTemp` (degrees), `speed`, `dutyCycle`
  (number), `boardConnection.connected`, `boardConnection.lost`, `boardConnection.ready`,
  `system.error`, `rideTogether.created|joined|riderJoined|riderLeft|lost|restored`,
  `rideTogether.signal.board|battery|down|wait|help|ok|sent|cleared`,
  `ride.end`. Each key needs a
  generic line; `<key>.<severity>` lines are optional. A line has `start` (one fixed phrase in Radio
  and Nova), an optional `minimal` (generic lines only; a short form such as "Motor…"), and an
  optional `full` pool `{ start, end, endChance }` holding the varied phrases, endings and easter
  eggs. Every phrase is one Kokoro call; the validator rejects empty phrases. Endings ship at
  `endChance` 0.2 so they stay a surprise.
- **Value clips**: one clip per number with its unit, spelled out (`minus five degrees.`):
  percent 0–100, degrees −30…300 (the clip says only "degrees", shared by °C and °F), number
  0–100 with no unit, and duration 15, 30, 45, 60, 90, 120, 150, 180 minutes with its preposition
  (`in forty-five minutes.`, `in one hour.`, `in two and a half hours.`). `catalog.json` `values`
  declares each type's clip set: a `{ min, max }` range, or a list (`duration`). A pack's `pack.json`
  `values` maps each type to `{ "<n>": "values/<type>/<n>.m4a" }`; `duration` is keyed by minutes
  (`"15"`…`"180"`), the same shape as `percent`. Every pack carries every declared clip. Speed and duty use bare numbers and a generic line ("Speed…") with no
  severity lines: the alert is time-critical, so it stays as short as possible.
- **Format**: AAC-LC in `.m4a`, mono 22 050 Hz, 40 kbit/s, for both effects and voice. Android
  `MediaCodec` and iOS `AVAudioFile` both decode it; Ogg Opus has no iOS decoder. Native must drop
  the AAC encoder priming (~1024 samples of leading silence) before joining clips. Intermediate
  WAVs are not kept.

Regenerate voice packs on a Mac dev machine with sox, ffmpeg, and a Python that has `mlx_audio`:

```sh
KOKORO_PYTHON=/path/to/venv/bin/python bun run alerts:packs            # all voice packs
KOKORO_PYTHON=/path/to/venv/bin/python bun run alerts:packs voice-radio  # one manifest
KOKORO_PYTHON=/path/to/venv/bin/python bun run alerts:packs --force    # re-synthesize every voice clip
```

The generator validates the manifests against `catalog.json` before generating, builds into a
`<pack>.staging` directory, and replaces the committed pack only after the result validates. `bun test scripts/alert-packs` fails when a committed voice pack misses a
key's generic line, a value clip, or a listed file. Kokoro is not bit-stable run to run, so a
voice `pack.json` records a `sources` hash per clip (text, Kokoro settings, fx) and only clips whose
hash changed are re-synthesized. Kokoro mispronounces "error"; Radio wording says "failure".

## Per-board ownership

Alert Rules are owned by one Board. The native alert engine loads **only the connected Board's**
enabled rules at session start (and on any rule edit), so switching Boards switches the effective rule
set: engine and UI both. Deleting a Board deletes its rules. Rules for a non-connected Board never
evaluate.

Preset row ids (`preset:<metric>`) repeat across Boards; uniqueness is per Board via the
composite primary key `(board_id, id)`.

Legal Mode is durable per-Board state in `board_settings`, independent of Board-owned Alert Rule
rows. Native combines that Board's `legalMode.enabled` with the app-wide Legal Policy jurisdiction
and adds a virtual geiger speed rule whenever rules load. Nothing is written to `alerts`. The speeds
come from the active Legal Policy Document, and a new document reloads the rules: see
[legal-policies.md](./legal-policies.md).

## Storage note

The `alerts` table schema lives in `modules/vescape-core/schema/database.json` (PK `(board_id, id)`). A preset row (`id = preset:<metric>`) uses only `board_id`, `id`, `control_id`, `spec`, and `created_at`; threshold, repeat, enabled, and config-relative columns are ignored because the preset definition owns them.

A config-relative `thresholdRule` crosses the bridge without a null `thresholdMaxOffset`
(`bridgeableAlertRule` in `modules/vescape-core/src/index.ts`): Expo's untyped-object converter
rejects `null` inside a nested object (`Value is null, expected an Object`). Native reads every
offset optionally, so an omitted key is the same value; top-level nulls are fine.

## Control IDs & implicit direction

Direction is hardcoded per control, not stored.

| `control_id`      | direction | value used               |
| ----------------- | --------- | ------------------------ |
| `speed`           | above     | `abs(speed)` km/h        |
| `battery`         | **below** | `batteryVoltage` V       |
| `duty`            | above     | `abs(dutyCycle) × 100` % |
| `motor-temp`      | above     | `tempMotor` °C           |
| `motor-current`   | above     | `motorCurrent` A         |
| `controller-temp` | above     | `tempMosfet` °C          |
| `batt-current`    | above     | `batteryCurrent` A       |
| `imu`             | above     | `pitch` °                |
| `footpad`         | above     | `adc1`                   |

## Geiger mode

Set `threshold_max` to add a range. Active range alerts run a native tick loop with a geiger tick
of the selected effects pack at the rule's level, `geiger:soft|mid|hard` → `geiger.<level>`. Rules
saved before the sound string grammar keep working through the parser: `preset:tick` → soft,
`preset:tick_hard` → mid, `preset:gamma` and `preset:sustained` → hard. An unknown level ticks soft;
`geiger:my:<id>` ticks with that My sound, or soft once it is gone.

The speed and duty cycle presets and the custom geiger form offer a Soft / Mid / Hard select.
On a preset it is the `geiger=<level>` option of the preset string, applied to every geiger point
the definition gives that metric; without it the definition's default plays (speed hard, duty cycle
soft). `preset(off)` keeps its options, so Off and back keeps the level. The interval shrinks linearly:

- at `threshold` → about 800 ms between ticks
- at `threshold_max` → the tick loops continuously

## Single-threshold rules: arm, announce, re-arm

A single-threshold rule announces when the metric crosses it, then latches. It says nothing more
until it re-arms: the metric must travel back past the threshold by that metric's re-arm margin
(`TelemetryMetricDef.alertRearmMargin`: 3 °C temperature, 5 pp duty, 3 km/h speed, 10 pp battery).
A value hovering on the threshold therefore cannot re-announce, and there is no time-based debounce
anywhere in the engine. Because no global cooldown safety net exists, any new alert rule flavor must
define its own re-arm condition or it will fire on every telemetry tick.

Set `repeat_every_seconds` to keep announcing on a fixed cadence for as long as the metric stays
past the threshold. Native floors it at `ALERT_REPEAT_MIN_SECONDS` (3 s). Re-arming resets the
repeat clock, so a fresh crossing announces immediately rather than waiting out the cadence.

A single sound rule stores `alert(<count>):<severity>`: the selected effects pack's `info`,
`warning`, or `critical` sound, played `count` times (1–5) per announcement, one beep spacing apart
(Android 350 ms, iOS 200 ms; a sound longer than that, such as HEV's three-beep critical, repeats
one spacing after it ends), so a rider can give different rules different signatures. The form
offers Info/Warning/Critical plus a beep count. `alert:` means one play; an unknown severity plays
`warning`. `alert(<count>):my:<id>` plays that My sound instead, `warning` once it is gone. Strings from before the
grammar still play: `preset:notify|beep|urgent` read as `info|warning|critical`, once. Schema v50
folded the former `beep_count` column into the string (`preset:beep` + 3 → `alert(3):warning`) and
dropped it; `tts` and geiger strings were left unchanged.

The latch and repeat clock are cleared only when a new Board Session starts, not on rule edits,
preset changes, idle pause, or backgrounding. Expanded preset rules get deterministic ids
(`preset:<metric>:<index>`), so changing a preset level keeps a rule latched.

### Ready audio

Safety-critical speed and duty cycle alerts stay hot in memory so their first Geiger tick, lead
beep, and voice line play without decode stalls, while non-critical voice content stays lazy:

- Starting a Board Session brings the player up (`wake`) and keeps it up until the session ends
  (`goIdle`). Android plays a looping silent track; iOS keeps its engine and `.playback` session
  running. Either way the output route, Bluetooth included, stays awake between sounds and the
  first sound after a quiet stretch is not clipped. Loaded sounds survive `goIdle`.
- The Android silent track always plays as media, even when the Alarm output is selected. Android's
  Flash notifications accessibility setting flashes the screen and camera light for as long as any
  alarm playback is active, so a silent alarm loop would flash for the whole session.
- **Active effects pack only:** Only the selected effects pack's 12 slots load at player creation
  (Android: on its own audio thread, which also runs Geiger ticks, off the main looper; iOS: on the
  player's audio queue). Switching packs or previewing another pack loads its slots on demand.
  Installing rules (`prepare`) decodes My sounds for slot overrides and `my:` rules, prepares a
  `MediaPlayer` per one-shot My sound on Android, and initializes Android TTS early only when an
  active speed or duty cycle rule uses `tts:`.
- **Critical voice tier (`speed` and `dutyCycle`):** `prewarmCritical` runs coalesced (at most one
  in flight per pack, skipped once every clip decoded) on a low-priority background queue and pins
  only the active voice pack's `speed` and `dutyCycle` lines (all wording levels) plus `number` `0..100`
  (107 to 108 clips). Switching voice packs evicts the previous pack's pinned clips. Live critical
  voice joins run on a dedicated high-priority voice queue/executor so background prewarm or lazy
  decodes cannot delay them; lead beeps and the first Geiger tick start immediately on both
  platforms without waiting on voice decoding.
- **Lazy voice for everything else:** Battery, temperature, weather, connection, ride-end, and
  group-ride voice lines decode on demand on the low-priority background queue under a bounded LRU
  byte budget (16 MB on Android Int16, 32 MB on iOS Float32; critical clips are pinned outside
  eviction). Non-critical voice lines whose PCM arrives more than 1,500 ms past
  their scheduled post-beep `due` time are dropped instead of playing late (their lead beep still
  plays).
- **Failed voice decodes:** A failed decode is retried once on the spot (Android: only codec
  failures; iOS: any failure). If that fails too, it is reported as `alert_voice_prewarm` when the
  clip was being loaded ahead of time or `alert_voice_decode` when a line needed it, and a
  non-critical clip is skipped for 5 s so a broken clip is not decoded over and over. Speed and duty
  cycle clips have no such wait: every alert that needs one tries again, because a late number is
  better than a missing one and the lead beep never waits for it. A line prepared ahead of time is
  kept only if all its clips decoded.
- On Android, `SoundSampleQueue` keeps at most the latest pending play per `SoundPool` sample and
  drops entries older than 500 ms so pending loads never burst stacked beeps simultaneously.
  `AlertTestSession` loads settings before constructing `AlertFeedback` and calling `prepare` so
  alert previews do not double-prewarm or reload `SoundPool`.
- iOS sounds lease a player node from a pool of attached nodes instead of attaching one per sound.
  Test and live players share the process-wide `AVAudioSession`. Only the last owner deactivates it
  so stopping a test leaves live alerts audible.
- **Latency monitoring:** Individual slow plays (`>= 100 ms` for critical ticks, beeps, or voice
  overrun; `>= 150 ms` for lazy plays) record `alert_audio_latency` Diagnostic Events (`sound`,
  `kind`, `tier`, `latency_ms`, `path`, `audio_route`, `cache_hit`, and optional
  `output_latency_ms`), plus one Sentry warning per critical kind per session. On `goIdle` and
  `release`, the player emits an `alert_audio_latency_summary` Diagnostic Event (and a single
  fingerprinted Sentry info summary for sessions with critical alerts) carrying p50, p95, and max
  latencies, stale drops, critical cache hit/cold-decode counts, audio route, and OS output latency.

### Board link cues

Native decides which Board Link changes the rider hears (`BoardLinkCues`, `.kt`, `.swift`), so a
link flapping at the edge of range next to a parked board stays quiet. It is reset with each Board
Session and fed by four events: board ready (the first telemetry after a connect), link loss (a
reconnect starting from Connected or Stale), a terminal connect failure, and every telemetry
sample's engaged flag (`isRefloatEngaged`, the predicate Idle Pause uses: RUNNING, TILTBACK,
WHEELSLIP).

| Event          | When                                                     | Plays                                              |
| -------------- | -------------------------------------------------------- | -------------------------------------------------- |
| Board ready    | the rider last heard `off`, or the session's first ready | `on`                                               |
| Board ready    | the rider last heard `on`, or the parked `off`           | nothing                                            |
| Link loss      | engaged within the last 30 s (`RECENTLY_ENGAGED_MS`)     | `off` at once                                      |
| Link loss      | otherwise (parked)                                       | nothing; arms a 30 s timer (`PARKED_OFF_DELAY_MS`) |
| Timer expires  | link still down                                          | `off`, once until the board is engaged again       |
| Engaged sample | a loss went unannounced, or the parked `off` played      | `ready`                                            |
| Connect fails  | the rider last heard `on`                                | `off`                                              |

A reconnect before the timer cancels it. The 30 s engaged window keeps a loss during a brief stop
mid-ride from counting as parked. After the parked `off`, the board coming back stays silent and so
do later losses: the rider already knows the link went down, and hears `ready` on stepping on.
Engaging re-arms the parked timer. A loss while riding always announces, because alert rules cannot
fire without telemetry.

`ready` (`severity.positive`, voice key `boardConnection.ready`, `CONNECTION` priority) tells a
rider stepping on that the link is live after it went down unannounced or silently came back. Like
`on` and `off` it speaks only at Voice detail Full and plays its effect otherwise. All three are
gated by the connection sounds switch (`connectionSoundsEnabled`); the decisions run either way.

### Announcement Queue

Everything that is not a telemetry alert plays through the native **Announcement Queue**
(`AnnouncementQueue.kt` / `AnnouncementQueue.swift`, one per alert player, confined to its audio
thread). Platform TTS queues (`QUEUE_ADD` / `AVSpeechSynthesizer`) cannot coordinate SoundPool or
voice-pack clips, priority, expiry, or pre-emption, so native owns the queue.

- **Members today:** every app cue, `on`, `off`, `ready`, `error`, `ride.end`, every
  `rideTogether.*`, and [Weather Alert](#weather-alerts) lines. Battery-at-connect lines are a
  planned producer. Phone only; the watch is unaffected.
- **Priority** (`AnnouncementPriority`), then oldest first: `CONNECTION` (`on`, `off`, `ready`,
  `error`; expires after 10 s) › `ADVISORY` (`ride.end`, `rideTogether.signal.*`, weather lines; 30 s)
  › `SOCIAL` (other `rideTogether.*`; 20 s). An item still waiting at its expiry is dropped, never
  played late.
- **One at a time:** the next item starts once the current one reports its `PlaybackOutcome`
  (effect, then voice line at Full).
  `PlaybackCompletion` fails an item on timeout so a missing sound or TTS callback cannot stall the
  queue. A long effect may overlap the start of its following voice line within the speech delay bounds.
- **Settle window:** an announced connect (`on`) opens a 4 s window (`ANNOUNCEMENT_SETTLE_MS`).
  Connection items play in it; everything else waits until it ends and the connect cue has
  finished.
- **Pre-emption:** a single-threshold alert's severity sound or spoken line (`playSingle`,
  `speakVoice`, `speakAfterSeverity`) plays immediately and holds the queue while it plays. The queued
  item playing at that moment is stopped (its speech cut; a short effect may tail out), then put back
  once unless it expired. The queue resumes 2 s (`ANNOUNCEMENT_QUIET_GAP_MS`) after the last critical
  item ends.
- **Geiger ticks and sustained tones never hold the queue**: they run continuously, so holding on
  them would starve it.
- **Disconnect:** an announced `off` drops everything queued (the playing item included) before
  queuing itself; releasing the player drops it all. A silent link change
  ([Board link cues](#board-link-cues)) leaves the queue and the settle window alone.

When multiple alerts fire on the same packet, SoundPool lets their clips or geiger loops overlap.
Within a single evaluation, the most urgent alert is sorted first for telemetry display
(Geiger over simple; higher threshold for above-direction controls, lower threshold for below-direction).
Single-threshold alerts then coalesce per control: only the most urgent announces, and the rest
latch silently. They are past their thresholds, so they are spent rather than pending.

### Weather Alerts

Forecast-driven voice lines about weather coming at the rider within 3 h. Native only:
`WeatherAlerts.kt` / `WeatherAlerts.swift` hold the pure **Weather Alert Evaluator**
(`evaluateWeatherAlerts`) and the `WeatherAlertMonitor` the Board Session owns.

- **Kinds:** storm, rain, wind (`WeatherAlertKind`), on two independent tracks (`WeatherAlertTrack`):
  storm/rain and wind.
- **Settings:** App Settings `weatherRainAlertLevel` and `weatherWindAlertLevel`
  (`off` / `sensitive` / `normal` / `extreme`, default `normal`), set from the Weather settings
  sheet behind the "…" button at the top right of Weather mode. Storms have no setting: they always speak.
  Native owns each level's thresholds (`WeatherAlertLevel`) and applies the settings live
  (`WeatherAlertSettings`); the sheet shows the gust gates (in the rider's speed unit) and rain chance via
  `getWeatherAlertThresholds`. A kind turned off forgets its event and never suppresses a
  different kind.
- **Priority:** storm and rain are exclusive: while storm has an active event, rain is silent but
  still tracks its ladder, so rungs it passes are consumed and it never speaks a stale rung once the
  storm clears. Wind is independent: its own event, ladder and re-arm; it neither suppresses nor is
  suppressed by storm/rain. When both tracks have a line due in one evaluation, the storm/rain line
  is enqueued first, then wind.
- **Data:** the Weather Coordinator's Open-Meteo forecast adds hourly `precipitation`,
  `wind_gusts_10m` and 12 `minutely_15` slots (`precipitation`, `weather_code`, `wind_gusts_10m`).
  Slots are absolute epoch times (`utc_offset_seconds`); each value describes the period before its
  timestamp, so a slot starts at timestamp − period. `minutely_15` precipitation is ×4 to mm/h.
- **Gate (rain):** a slot more than 1 h out counts from the hourly series at the level's chance and
  intensity (Sensitive ≥30 %, ≥0.3 mm/h; Normal ≥50 %, ≥1 mm/h; Extreme ≥70 %, ≥4 mm/h); at 1 h
  or less from `minutely_15` at the intensity alone, no probability gate. The event is the
  earliest counting slot; its lead is measured to the slot's start.
- **Gate (storm):** `weather_code` 95/96/99 (thunderstorm only), no probability gate, in both
  series. Freezing drizzle/rain (56/57/66/67) is not storm; it counts as rain only through the rain gate.
- **Gate (wind):** `wind_gusts_10m` (peak over the slot) ≥40 / ≥55 / ≥70 km/h at Sensitive /
  Normal / Severe, no probability gate.
- **Ladder:** the first line speaks the lead rounded down, to 30 min above 1 h (capped at 3 h), to
  15 min from 15 to 60 min, "now" under 15 or already raining. It consumes every rung at or above
  it. After that only a closer rung (2 h, 1 h, 30, 15 min, now) speaks, once; a jump closer speaks
  the new rung only.
- **Gap:** a rung above 1 h less than 30 min after the previous line of the same track is skipped
  (consumed). Per track, so a wind line never starves a storm/rain rung or the reverse.
- **Escalation only:** a downgrade, delay or vanished event (also across the 1 h series handover)
  is silent and keeps the state. After 30 min with no slot over the threshold the kind re-arms.
- **Stale guard:** a forecast older than `WEATHER_ALERT_MAX_FORECAST_AGE_MS` (30 min) is silent.
- **Lifecycle:** evaluated on every forecast refresh, only while the Board is `Connected`. Board-ready
  never evaluates the cached forecast: it forces a fresh fetch at the newest GPS Fix past the
  10 min / 1 km gate (`WeatherCoordinator.refresh`; before any Fix, the first Fix fetches), and the
  result is evaluated when it lands. Its line queues behind the connection cues and settle window,
  so it plays when both are done; it is queued only on landing, so the 30 s advisory expiry never
  runs while the fetch is out. A failed fetch is silent; the next Fix past the gate retries. State survives Bluetooth dropouts and is cleared when the dropout grace ends the ride.
- **Voice:** `weather.<kind>` + `duration` and `weather.<kind>.now` for `storm`, `wind`, `rain`;
  storm and rain add `percent` (the slot's precipitation probability, nearest 10, 10–100) on lines
  above 1 h; nearer lines read `minutely_15`, which has no probability, and `.now` lines never do. At `warning` severity through `speakAdvisory`. Silent at Voice detail Off. Radio
  adds endings at Full ("seek shelter", "reduce speed"); Nova has none. Nicole adds
  playful Full variants and occasional endings while keeping the weather kind and lead time explicit.

## Message mode

Single-threshold alerts may use native text-to-speech by storing the spoken template directly in `spec`, with a severity variant:

```text
tts(warning):Battery {voltage} volts, {percent}%
```

`spec` is read by one sound string parser per platform (`AlertSoundString.kt`,
`AlertSoundString.swift`, `src/modules/alerts/lib/alertSoundString.ts`): `kind(variant):sound`,
split on the first `:` after the kind and optional variant, so colons inside the message are part
of the message.

- `alert(3):warning` → the pack's warning sound, 3 times (see above)
- `tts(info|warning|critical):Battery {value} {unit}` → severity sound once, then speak the template
- `tts:…` (no variant) or an unknown variant → `warning`, so rules saved before severity need no
  migration
- `voice(info|warning|critical):<key>:<value>` → severity sound once, then the voice line (see
  [Voice](#voice)); a custom rule stores `voice(<severity>):`

The form's **Severity** select (Info/Warning/Critical, default Warning) on the Message tab sets the
variant, which plays the selected effects pack's `severity.<variant>` sound once. Speech starts
once the sound has played, no earlier than 350 ms after it starts (`ALERT_SPEECH_DELAY_MS`) and no
later than 1.5 s (`ALERT_SPEECH_MAX_DELAY_MS`): a short sound, even a pack's three-beep critical, never
overlaps the speech, while a longer recorded effect keeps its tail playing under it. A newer announcement cancels speech still waiting on an older one's sound.

Message mode is single-threshold only (one-shot or repeating). Geiger/range alerts (`threshold_max != null`) use geiger presets and must not use `tts:`. Native should guard against invalid stored combinations.

Templates render from current alert values when the rule fires:

| placeholder   | meaning                                                        |
| ------------- | -------------------------------------------------------------- |
| `{value}`     | current primary value for the alert control                    |
| `{threshold}` | configured threshold                                           |
| `{unit}`      | display unit for the alert control                             |
| `{voltage}`   | current battery voltage, battery alerts only                   |
| `{percent}`   | current estimated battery state of charge, battery alerts only |

`{percent}` requires a valid Board battery config. If a placeholder is unavailable, native should avoid speaking raw braces and should record a Diagnostic Event.

Runtime behavior:

- Android native `TextToSpeech` speaks from the foreground service so messages can fire while JS is suspended.
- Android presets, app cues, and TTS use the selected audio output: Alarm (default, including existing installs) or Media. Switching streams during a session recreates the SoundPool, reloads assets, and restarts active Geiger loops. iOS retains its existing playback session and hides this Android-only choice.
- TTS is initialized lazily when rules include a `tts` message and speech plays as soon as possible. Do not pre-generate or cache message audio.
- Message alerts vibrate once, same as one-shot preset alerts.
- If multiple spoken messages compete, the most urgent alert wins and may stop a less urgent spoken message.
- Spoken messages play over active geiger ticks; geiger loops are not paused or ducked.
- Preview supports `tts` templates with sample placeholder values and plays the severity sound first.
- There is no app-level template length limit beyond what native storage and the platform can handle.

## Alert Presets

An Alert Preset is one row in `alerts` per Board and metric, id `preset:<metric>`, whose `spec` is
a preset string:

```
preset(<level>)[:<key>=<value>[,<key>=<value>…]]
preset(normal)
preset(normal):geiger=mid
preset(off):geiger=mid,match=on
```

The row holds only what the rider chose: the level and options. Every point's threshold and sound
come from `modules/vescape-core/shared/alert-preset-definitions.json`, so a changed definition
reaches every rider with no migration. Options:

| key      | values                  | meaning                                                    |
| -------- | ----------------------- | ---------------------------------------------------------- |
| `geiger` | `soft` · `mid` · `hard` | tick level for the preset's geiger points                  |
| `match`  | `on`                    | config-relative points follow the board config (see below) |

Unknown keys are ignored and kept, so an older app reads a newer row. A row exists only when it
differs from the app default, `preset(normal)` with no options: a metric without a row is the
default, and picking Normal with no options deletes the row. Board creation and migrations follow
the same rule, so defaults stay observable. Off is `preset(off)`, never a deleted row, so the app
can tell "turned off" from "never set". Battery needs a valid battery config before its preset
expands.

Native expands preset rows whenever it loads rules: the session evaluator, gauge markers,
descriptions, chart references, and previews all read the expanded list, and JS never expands.
Unsaved add-board drafts call the synchronous native `previewAlertPreset` operation, which expands
a draft preset string without touching the database. Fixed points carry concrete thresholds; with
`match=on` a point carries a relationship to a board config field instead, resolved from Last Known
Board Config Values (Refloat) or Last Known Motor Config Values (MCCONF) and following fresh
reads/writes:

| metric            | field                | config  | units    |
| ----------------- | -------------------- | ------- | -------- |
| `duty`            | `tiltback_duty`      | Refloat | fraction |
| `motor-temp`      | `l_temp_motor_start` | MCCONF  | °C       |
| `controller-temp` | `l_temp_fet_start`   | MCCONF  | °C       |

What a field id means (which config it lives in, its scale, and the value at which the board's own
protection is off (duty `1.0`)) is a property of the field, not of the rule, so it lives in one
table mirrored across TS and both platforms (`configRelativeFields`) rather than on every row. A
field that is missing, unread, or disabled leaves the relationship inactive: no sound or gauge
marker comes from it until the board supplies a value.

The rider's own Alert Rules for the same metric sit beside the preset row and fire together with
its points. The metric screen shows the level switch (and Soft / Mid / Hard for geiger metrics),
then the rider's rules, then **+ Add custom alert**. There is no edit of a preset's points: to replace
them, set the preset Off and add rules.

`applyAlertPreset` sets the level or an option. Native rewrites the preset row in one database
transaction, reloads evaluation, and publishes an `alerts` data-change event.

### Levels

Four levels, safest first: **Off**, **Safe**, **Normal**, **Minimal**. `off` (and any guard failure)
expands to no rules. Safer levels add more warning points and start earlier; Minimal warns late and
only at the extreme.

### Metrics & families

Five metrics, in two feedback families:

| metric            | family   | feedback                                                           |
| ----------------- | -------- | ------------------------------------------------------------------ |
| `battery`         | discrete | one voice rule per SoC % point; needs a valid Board battery config |
| `motor-temp`      | discrete | one voice rule per °C point                                        |
| `controller-temp` | discrete | one voice rule per °C point                                        |
| `speed`           | geiger   | one range rule, start scaled by Rider Top Speed                    |
| `duty`            | geiger   | one range rule over % duty                                         |

- **discrete** → one single-threshold `voice(<severity>):<key>` rule per configured point (see
  [Voice](#voice)).
- **geiger** → one range rule (`threshold` → `thresholdMax`); the start drops with protection while the
  ceiling stays fixed.

Both native expanders consume the single preset definition; edit that file to change preset values.

### Board Top Speed & units

`topSpeedKmh` (a **Board Settings** key, default 50 km/h when missing) scales the speed preset's
thresholds and the speed gauge full-scale. It is the rider's self-assessed top speed for that
Board, not a legal or firmware limit. The Add Board wizard sets it with a dial at the
bottom of the speed alert step, so the gauge and its alert range rescale while the dial moves; the
Board's settings edit it later.

All stored thresholds and telemetry stay metric (km/h); conversion happens at presentation and input
boundaries. Because native expands the speed preset from `topSpeedKmh`, the preset definition, and
the current display unit on every load, changing display units re-expands speed presets to
whole-number endpoints in the newly selected unit (changing actual firing speeds without
accumulating rounding drift). Custom/manual alert thresholds and `topSpeedKmh` are preserved
verbatim across unit switches and never overwritten with rounded display values unless edited.
