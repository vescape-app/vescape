# Launch splash preview and debugging

Use this guide for the Android and iOS launch animation, its transition to Home, or a startup spinner that appears between the splash and the map.

## Preview an animation without building

1. Open [launch-splash-preview.html](./examples/launch-splash-preview.html) directly in a browser. The file contains the HTML, CSS, SVG paths and JavaScript. No server, Metro or app build is needed.
2. Select a HUD variant. The brush variant is the reference for both platforms. The radial, individual and horizontal variants are useful for comparing motion. Replay at 1× to judge timing, then pause or scrub at 0.25× to inspect the stroke front, corners and gaps.
3. Set **App ready after** lower than the intro duration to see the logo and HUD continue moving during the fade. Use a longer load to inspect the sygnet gradient loop. Toggle glow or move its sliders while paused to compare the same frame.
4. Use **Local Home screenshot** to put a screenshot of the current Home screen under the animation. **Overlay at 55%** shows the alignment between the wireframe and Home. The default backdrop is schematic. The screenshot picker loads a local image in the browser, and rider screenshots stay out of the repo.

For an inline T3 Code preview, call `html_preview` with the absolute HTML path and inspect the result for console errors, layout and the frame at the chosen time. Pass its `contentHeight` and the same path to `html_render`. To inspect an exact frame, pause and scrub or call `renderAt(ms)` in a temporary copy. Keep the saved prototype interactive.

The reference opens paused at 710 ms with the brush HUD, glow at 15%, sygnet glow at 25%, blur at 16 dp and a 1 s fade. The 1850 ms readiness slider is a simulated load time. SVG bloom and the screenshot help judge the look. Check the installed APK for Android Canvas rendering, touch handling and actual startup time.

## Debug startup in the app

- **App readiness** lives in [launchSplash.tsx](../../src/bootstrap/launchSplash.tsx) and [useMainMapLifecycle.ts](../../src/screens/main/map/useMainMapLifecycle.ts). Home waits for its first rendered map and camera reveal. Deep links, map failures and the launch deadline also release the splash. A deadline must leave the map load running so a late callback can still succeed.
- **Animation and touch** live in [LaunchSplash.kt](../../modules/vescape-core/android/src/main/java/expo/modules/vescapecore/splash/LaunchSplash.kt) and [LaunchSplashView.kt](../../modules/vescape-core/android/src/main/java/expo/modules/vescapecore/splash/LaunchSplashView.kt). The overlay starts fading and releases touch on dismissal. Its frame callback continues until the overlay is removed. [iOS uses the same brush animation and fade](../../modules/vescape-core/ios/splash/LaunchSplashView.swift). Follow the bidirectional `@parity` links for the logo, HUD geometry, brush and fade when adjusting either implementation.
- **Map loading** has distinct paths for cold launch, a later style switch, and a return from background. During cold launch the splash covers loading. After a long background stay the existing spinner can appear on a partial Mapbox frame. A full frame, idle, error or timeout clears that wait. See [Mapbox patch notes](./mapbox-patches.md) for what the Android frame events report.

### Reproduce a report

1. For a reported startup regression, use the same build and launch path. Check a fresh process start separately from a resume, and test immediately after a phone reboot if the report only happens then. A useful recording includes the launch tap, first visible splash frame, start of the fade and the first visible map or error state.
2. Read the recording in order. A wordmark with a spinner immediately after the native splash points to an early handoff or a second app loading view. Map controls over a blank map point to readiness or camera reveal. A spinner over an already-rendered map on resume points to the map frame signal or the resume observer.
3. On Android, build and install the current branch with `bun run android:release --device <serial>`. Get the serial from `adb devices -l`. A release APK embeds JS and avoids Metro startup cost. On iOS, use `bun run ios "<simulator name>" --configuration Release --no-bundler --no-install` to build and install a Release app with embedded JS. Read [native sync](./native-sync.md) for the build flow. Before drawing UI conclusions, confirm that the installed build came from the workspace you changed.
4. Check the smallest scenario that exercises the change. For fade timing, check a fast and a slow load. For map readiness, verify a cold start, a later switch to satellite, and a slow resume if that path changed. On slow or offline startup, verify that the splash has a bounded wait and that a real error offers the usual recovery. To check for a performance regression, compare the same device, build type and launch scenario. Measure time to visible or interactive Home separately from time until the overlay reaches zero opacity.

HTML checks are enough for tuning the look. Rebuild once the motion is agreed or when the change affects native rendering, real map readiness or touch. Count a device start as verified only when you observe that scenario on the new build.
