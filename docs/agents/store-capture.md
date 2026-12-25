# Store Screenshots And Preview Videos

Both drive a Release build of the real app with the restored fixture database and a replayed Debug
Recording. Device preparation is shared with the [smoke suite](../../e2e/README.md#smoke) and lives
behind `CaptureDriver` in `scripts/lib/androidCapture.ts` and `scripts/lib/iosCapture.ts`. Anything
platform-specific belongs there, never in a second flow set.

## Screenshots

```sh
bun run screenshots                                          # asks for platform, then device
bun run screenshots --platform ios --device 'iPhone 17 Pro Max'
bun run screenshots --platform android --device <serial> --panel 4 --no-build
```

- One flow set, `e2e/flows/screenshots/*.yaml`, produces nine panels per platform in the gitignored
  `screenshots/android` and `screenshots/ios`, with the same names and order.
- `--device` needs an explicit `--platform`. `--replay <name>` defaults to `replay-thor301`.
- It builds every time, because the package id cannot tell a screenshot build from a dev install. Use
  `--no-build` only when a screenshot build is already on the device.
- Store sizes are 1080x2400 for Play and iPhone 17 Pro Max (1320x2868) for App Store Connect; other
  devices get a warning. iOS must be a simulator, since `simctl status_bar` has no device equivalent.
- Location is pinned to `CAPTURE_LOCATION`, so both sets match before the first replayed GPS fix. A
  physical Android device keeps its own location.
- `EXPO_PUBLIC_SCREENSHOTS=1` hides developer chrome: the no-board pill, render-rate warnings.
- Replay Warmup fills the first six minutes at once and then plays at 1× (ADR 0048). The recording must
  outlast the whole run, warmup included.

### Fixture database

`shared/fixtures/screenshot-db.zip` is committed, and shared with smoke. Regenerate it when its dates
look stale:

```sh
bun run scripts/sanitize-db-fixture.ts <backup.zip> [--rides 2]
```

It keeps the last rides; drops diagnostics, Privacy Zones, Board Warnings, Favorites and other boards;
renames the board, tunes, rider and device MAC; and moves timestamps so the newest ride reads as today.
Without the zip the run still works, with empty History.

## Preview videos

```sh
bun run preview --platform ios --device 'iPhone 17 Pro Max'
bun run preview --platform android --device Medium_Phone
bun run preview --platform ios --scene ride --no-build
```

| Scene          | Shows                                                                                                                       |
| -------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `tour`         | Default. Ride, live telemetry drawer, map, History and two ride details                                                     |
| `ride`         | One minute of the moving dashboard, for a landing-page hero                                                                 |
| `store`        | Shorter tour, also exported at 886×1920 and 30 fps, and checked against the App Store's 15–30 s range without being trimmed |
| `history`      | Ride overview, metric toggles, chart pinch and scrub, full-screen graphs, saving a Favorite                                 |
| `board-alerts` | Speed and duty presets, live telemetry strip, IMU dial and charts                                                           |

- Needs `maestro`, `ffmpeg` and `ffprobe`, plus `adb` or Xcode's `simctl`.
- `--no-build` needs a preview build from this workspace, not a smoke, screenshot or dev build.
  `--platform both` runs iOS, then Android.
- `EXPO_PUBLIC_PREVIEW=1` forces dark mode and fills the first seven minutes. Rider controls, including
  the record button above History, stay visible.
- `history` and `board-alerts` use `bunx agent-device@0.21.23` for real two-finger gestures, which
  Maestro cannot make. The other scenes use Maestro.
- Startup and fixture restore stay out of the footage. Appearance and touch indicators are restored
  after each take.
- Output goes to the gitignored `previews/<platform>/<scene>/`: the full-resolution original and a
  silent 720 px web MP4. Android's recorder stops at 180 seconds, and Play wants a YouTube URL.

### Watch footage

Android takes also film the Wear emulator, with no pairing. The script boots the Wear AVD if needed
(`WEAR_AVD=<AVD>` picks it), installs the current watch app and plays `watch-preview.jsonl` in step with
the phone. The videos are saved beside the phone's as `watch-*-raw.mp4` and `watch-*-web.mp4`.

After changing the recording, run `bun scripts/generate-watch-fixtures.ts`; new map tiles need
`EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN`. View the watch replay alone with
`bun run scripts/wear.ts replay preview`.
