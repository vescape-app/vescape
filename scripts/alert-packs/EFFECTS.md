# Effects packs

Effects packs (Arc, Pulse, HEV) are authored or imported and committed as finished
files under `shared/alerts/packs/effects-<id>/`. Nothing generates them; `bun run alerts:packs`
builds voice packs only. Runtime behavior (slot fallbacks, previews) is in
[docs/alerts.md](../../docs/alerts.md#sound-effects).

## Slots

Required in every pack:

| Slot                | Sound                                |
| ------------------- | ------------------------------------ |
| `severity.positive` | short confirmation sound (cues only) |
| `severity.info`     | info alert (HEV/Pulse: 1 beep)       |
| `severity.warning`  | warning alert (HEV/Pulse: 2 beeps)   |
| `severity.critical` | critical alert (HEV/Pulse: 3 beeps)  |
| `geiger.soft`       | lightest geiger tick                 |
| `geiger.mid`        | middle geiger tick                   |
| `geiger.hard`       | hardest geiger tick                  |

Optional; a missing slot plays its fallback (native `OPTIONAL_SLOT_FALLBACK` /
`optionalSlotFallback` in `EffectsPacks.kt` / `EffectsPacks.swift`):

| Slot                       | Fallback            |
| -------------------------- | ------------------- |
| `cue.on`                   | `severity.positive` |
| `cue.off`                  | `severity.warning`  |
| `cue.ride.end`             | `severity.info`     |
| `cue.rideTogether.created` | `severity.positive` |
| `cue.rideTogether.joined`  | `severity.positive` |

All three built-in packs fill every optional slot. Effects packs never contain voice.

## File format

- AAC-LC in `.m4a`, mono, 22 050 Hz, 40 kbit/s, no metadata. Native drops the ~1024-sample AAC
  encoder priming.
- No loudness normalization is applied anywhere. Match the existing packs by ear: synthesized
  tones sit around −6 dBFS peak (sox `vol 0.5`), recorded clips peak just below 0 dBFS. Keep peaks
  under 0 dBFS.
- No length limit is enforced. Severity sounds stay short (≤ ~1.1 s) except Arc's, whose recorded
  tails run up to ~5 s under the voice (speech starts at most 1.5 s in); ticks ~10–25 ms;
  the longest cue today is 4.3 s (Arc `cue.rideTogether.created`). Every slot is decoded into
  memory at player start, so keep files short.

Export a WAV from the DAW, then encode it (bitexact flags keep re-encodes byte-identical):

```sh
ffmpeg -v error -y -i slot.wav -ac 1 -ar 22050 -c:a aac -b:a 40k -map_metadata -1 \
  -fflags +bitexact -flags:a +bitexact severity.info.m4a
```

## pack.json

```json
{
  "id": "hev",
  "kind": "effects",
  "voice": "radio",
  "format": "aac-lc m4a, mono 22050 Hz",
  "slots": {
    "severity.positive": "severity.positive.m4a",
    "geiger.hard": "geiger.hard.m4a"
  }
}
```

`slots` maps every filled slot to its file, relative to the pack folder. `voice` names the voice
pack the `matching` Voice setting plays (`nova` or `radio`).

## Adding a pack

1. Create `shared/alerts/packs/effects-<id>/` with the `.m4a` files and `pack.json`.
2. Register the id in `EFFECTS_PACK_IDS` (`modules/vescape-core/android/.../alerts/EffectsPacks.kt`),
   `effectsPackIds` (`modules/vescape-core/ios/alerts/EffectsPacks.swift`), and `EFFECTS_PACKS`
   (`src/modules/settings/lib/appSounds.ts`, display name and matching voice).
3. Run `bun run copy:shared` (or `bun run android` / `bun run ios`) to copy packs into the native
   asset folders.

## Arc recordings

Arc's severity sounds and cues are recordings, mastered in mono to raise their average level
before the AAC encode above:

```sh
sox -D -R input.wav -r 22050 -b 16 -c 1 slot.wav channels 1 rate 22050 \
  compand 0,0.1 '6:-80,-80,-40,-25,-20,-12,0,-10' norm -1.5
```

## HEV temporary resynthesis

TODO: Replace the six Half-Life 2-derived sounds below with independently designed sounds.
All six use spectral resynthesis rather than direct recordings. Permission to redistribute
these derived assets has not been established.
Source: [HL2 Soundlist](https://hl2sounds.ceifa.dev/), audio under `/hl2/sound/<path>`.

| HEV slot                   | Reference recording         | Processing                                             |
| -------------------------- | --------------------------- | ------------------------------------------------------ |
| `cue.on`                   | `items/suitchargeok1.wav`   | Spectral resynthesis                                   |
| `cue.off`                  | `items/suitchargeok1.wav`   | Resynthesis with descending ticks and lower buzz       |
| `severity.positive`        | `common/warning.wav`        | Resynthesis with rising pulses                         |
| `cue.ride.end`             | `common/warning.wav`        | Resynthesis with a descending step and repeated finish |
| `cue.rideTogether.created` | `ui/buttonclick.wav`        | Spectral resynthesis                                   |
| `cue.rideTogether.joined`  | `ui/buttonclickrelease.wav` | Spectral resynthesis                                   |

The base recreations use Griffin–Lim reconstruction from magnitude spectra at 22 050 Hz,
with a 1024-sample Hann window, 128-sample hop, random initial phase, and 180 iterations.
They retain the reference duration.

Disconnect uses the Connect reconstruction in the same event order: its three opening ticks are
shifted by +2, 0, and −2 semitones over 0–112, 112–224, and 224–352 ms respectively; the buzz
from 352 ms onward is shifted down four semitones. Pitch shifts preserve each segment's duration,
with short fades at segment boundaries. Both connection cues are about 1.48 seconds long.

Ride end and Positive repitch the warning reconstruction's three pulses directly, retaining its
sharp texture and pulse onsets at 0, 78, and 174 ms. Ride end applies +2, 0, and 0 semitones;
Positive applies 0, +2, and +4 semitones. These pitch shifts use resampling: the shifted pulses
shorten slightly, while their onset positions and total cue duration of about 278 ms remain fixed.
No harmonic smoothing, added notes, or EQ is applied.

The connection pair shares gain adjusted to −6 dBFS maximum peak before AAC encoding. The other
four recreated sounds are individually adjusted to −6 dBFS peak before encoding.
Info, Warning, Critical, and the Geiger ticks retain the synthesis below.

## Sox recipes (HEV, Pulse)

The remaining HEV severity alerts and ticks, and Pulse's tones, were synthesized with sox.
Arc and Pulse's two Ride Together cues are recordings. Build the WAV, then encode it as above.

```sh
R="-D -R -r 22050 -b 16 -c 1"
# tone OUT DUR SYNTH VOL FADE_IN FADE_OUT [EXTRA_FX...]
tone() { o=$1 d=$2 s=$3 v=$4 i=$5 f=$6; shift 6
  sox $R -n "$o" synth "$d" $s "$@" fade t "$i" "$d" "$f" vol "$v"; }
gap() { sox $R -n "$1" trim 0 "$2"; }   # gap OUT SECONDS
# join: sox -D -R a.wav b.wav ... slot.wav
```

Defaults where a slot gives none: vol 0.5, fade in 0.005, fade out 0.02.

### HEV

Beep: `tone b.wav 0.24 "sine 967" 0.5 0.01 0.02`, beeps separated by `gap g.wav 0.18`.

```sh
# severity.info / warning / critical: 1 / 2 / 3 beeps
sox -D -R b.wav slot.wav
sox -D -R b.wav g.wav b.wav slot.wav
sox -D -R b.wav g.wav b.wav g.wav b.wav slot.wav
# geiger.soft / mid / hard
tone slot.wav 0.012 "sine 1800" 0.35 0.001 0.008
tone slot.wav 0.008 whitenoise 0.6 0 0.006 highpass 1500
tone slot.wav 0.014 whitenoise 0.9 0 0.01 highpass 600 overdrive 6
```

### Pulse

Beep: `tone b.wav 0.2 "sine 880" 0.5 0.01 0.05`, beeps separated by `gap g.wav 0.16`;
severity.info / warning / critical are 1 / 2 / 3 beeps as in HEV.

```sh
# severity.positive
tone 1.wav 0.12 "sine 659" 0.5 0.01 0.06; gap 2.wav 0.02
tone 3.wav 0.24 "sine 988" 0.5 0.01 0.18; sox -D -R 1.wav 2.wav 3.wav slot.wav
# cue.on
tone 1.wav 0.14 "sine 587" 0.5 0.01 0.08; gap 2.wav 0.02
tone 3.wav 0.26 "sine 880" 0.5 0.01 0.2; sox -D -R 1.wav 2.wav 3.wav slot.wav
# cue.off
tone 1.wav 0.14 "sine 880" 0.5 0.01 0.08; gap 2.wav 0.02
tone 3.wav 0.26 "sine 587" 0.5 0.01 0.2; sox -D -R 1.wav 2.wav 3.wav slot.wav
# cue.ride.end
tone 1.wav 0.12 "sine 784" 0.5 0.01 0.06; tone 2.wav 0.12 "sine 659" 0.5 0.01 0.06
tone 3.wav 0.36 "sine 523" 0.5 0.01 0.3; sox -D -R 1.wav 2.wav 3.wav slot.wav
# geiger.soft / mid / hard
tone slot.wav 0.015 "sine 1400" 0.3 0.002 0.01
tone slot.wav 0.02 "sine 1000" 0.5 0.001 0.014
tone slot.wav 0.022 "square 700" 0.45 0 0.016
```
