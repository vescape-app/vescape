# Native build sync

`ios/` and `android/` are generated state, not durable source. They drift from their durable inputs
whenever a branch switch, a config plugin edit, or a new native source file lands, and the failure
is confusing: Xcode cannot resolve a Swift type that is plainly sitting in `modules/vescape-core/ios/`.

`scripts/native-sync.ts` fingerprints the durable inputs, compares them with the last successful
sync, and runs only the sync step that is actually stale. It is wired into the blessed run commands,
so there is nothing extra to remember:

```bash
bun run ios       # native:sync ios && expo run:ios --device
bun run android   # device picker (phones only) -> native:sync android && expo run:android
bun run native:sync ios   # sync only, no app run
```

`bun run android:release` is the same Android flow at `--variant release`: the JS is Hermes-compiled
and bundled into the APK instead of served by Metro, so the app runs at production speed. It still
reads `.env.local`, so the application id keeps the `.dev` suffix and the server URL stays whatever
local dev points at. It installs straight over the debug build (both sign with the debug keystore
locally; only Fastlane supplies the upload keystore). Use it whenever a debug build is too slow to
judge, camera and map motion especially. Rebuilding is the only way to pick up a JS change.

Output always names the reason before it does anything (`+` added, `-` removed, `~` changed):

```text
native-sync ios: pod install refreshes the Pods project because:
  ~ modules/vescape-core/ios#layout
```

## Three scopes

**Shared assets** (Android only): content hashes of everything `copy:shared` reads out of `shared/`
(alert audio, legal policies), plus a check that each expected copy is actually on disk. Drift or a
deleted copy re-runs `copyShared()`. Steps run in order, so this lands before any prebuild.

**Prebuild** (both platforms): content hashes of `app.config.ts`, `clerk-theme.json`, `package.json`, `bun.lock`,
`plugins/`, `patches/`, every `modules/*/expo-module.config.json` and `modules/*/package.json`. iOS
adds `targets/` and, from `watch/watchos/`, `expo-target.config.js`, `icon.png` and `pods.rb`
(`@bacons/apple-targets` turns those into Xcode and Podfile targets and the app icon). Android adds `watch/`
(`withWearMirror` copies the Wear OS Mirror into `android/wearos/`). Any change here means the
generated native project is stale, so the script runs `expo prebuild --platform <p> --no-install`.

Because `watch/` is a prebuild input, editing the Wear Mirror is enough: the next `bun run android`
or `bun run wear:*` re-runs prebuild, and the plugin re-copies the source. Nothing hand-copies
`android/wearos/`.

**Pods** (iOS only): content hashes of `modules/*/ios/*.podspec`, plus a hash of the sorted **file
path list** under each `modules/*/ios/`. CocoaPods compiles whatever the podspec globbed at
`pod install` time, so a newly added Swift file stays invisible to Xcode until Pods are regenerated.
Editing an already-compiled file needs no refresh, which is why this scope hashes paths, not
contents: normal Swift work never pays for a `pod install`.

On iOS the two scopes chain: a prebuild regenerates the Podfile, then the sync plan runs
`pod install` once. Passing `--no-install` to Expo prevents a duplicate CocoaPods install.

## The same drift hits the Swift test target

`bun run test:ios` builds `modules/vescape-core/Package.swift`, which globs `ios/` instead of listing
files, so a new test needs no manifest edit. SwiftPM memoizes the evaluated manifest keyed on
`Package.swift`'s contents, though, and a new file leaves those contents identical: the stale memo
would keep the old source list and the new test would silently never run. `scripts/test-ios.ts`
therefore reuses `podsFingerprint()` (the same sorted-path-list signal Pods drift on) and drops the
SwiftPM manifest memo when the layout moves. Its own fingerprint lives in `.expo/test-ios/`.

CI runs `test:ios` whenever iOS native sources change: the SwiftPM package globs
the same tree CocoaPods ships, so it is the only pre-release compile of that Swift. A cold build
needs `IOS_TEST_TIMEOUT_MS` well above the local default.

The app ships GRDB 6.24.1 (`VescapeNative.podspec`), the last 6.x published to CocoaPods trunk; later
6.x tags are SwiftPM-only. The SwiftPM test target cannot use it: no 6.x before 6.29.3 imports Darwin
for `strcmp`, so GRDB fails to compile under SwiftPM on current Xcode. `Package.swift` pins
`6.29.3` up to the next major, so the migrator semantics under test are the ones that ship.
`VescapeNative.podspec` pins `Sentry/HybridSDK` to the version `@sentry/react-native` bundles; bump them
together.

SwiftPM bundles the shared preset JSON through `SharedResourcesPlugin` for both the iOS test
library and the macOS persistence host. The plugin resolves the existing iOS resource symlinks
and copies their contents into build outputs. Declaring those symlinks as ordinary SwiftPM
resources is unsafe: the legacy build system preserves the relative links inside the bundle,
where their targets no longer exist. Generated JSON stays in the build directory; the canonical
shared files and CocoaPods resource configuration remain unchanged.

## Why the scopes are platform-lopsided

Android has no Pods equivalent: Gradle autolinking resolves Kotlin sources through a directory glob
at build time, so adding a file under `modules/*/android/` needs no regeneration step.

`shared/` is the single source of truth for alert packs, cell presets, and replay fixtures. iOS
reads single files through committed symlinks: `legal-policies.json` under `modules/vescape-core/ios/`
for the phone host, `cell-presets.json` and `refloat-field-overlay.json` under
`modules/vescape-core/core/swift/` for `VescapeCore`. On Kotlin, `:vescape-core-jvm` packages those two
straight from their source directories as Java resources, so the phone host must not bundle them
again. Directories (`alert-packs/`, `fixtures/`) need real copies because CocoaPods does not expand a
symlinked directory. Gradle cannot follow a symlink out of the module, so the Android host gets real
copies of the files it reads. All copies are generated state: gitignored, and regenerated by
`copy:shared`.

Never commit the copies under `modules/vescape-core/android/src/main/assets/` (`alert-packs/`,
`data/`, `fixtures/`), `test/resources/`, or `modules/vescape-core/ios/alert-packs/`. They duplicate `shared/` byte for byte and go stale silently. Build paths
that skip `native-sync` get them from the `postinstall` hook, and CI/release call `copy:shared`
explicitly.

## Cache

The last successful fingerprint lives in `.expo/native-sync/<platform>.json` (gitignored, so it is
per-machine and per-checkout). It is written only after the sync command exits 0, and it fingerprints
the tree _after_ the sync, because prebuild can rewrite its own inputs. A missing cache (a fresh
clone, or after `bun run clear`) is treated as unknown state and triggers a prebuild.

To change what counts as a durable native input, edit the input lists at the top of
`scripts/native-sync.ts`. Never hand-edit `ios/` or `android/` to fix drift.

## Pods project UUID collisions with Swift packages

React Native 0.86.3 can assign an existing Pods object UUID to a Swift package dependency during
`post_install`. With Clerk installed, `xcodebuild -list -project ios/Pods/Pods.xcodeproj` fails with
`XCSwiftPackageProductDependency _setSavedArchiveVersion:` and reports a damaged project. The
`react-native@0.86.3` Bun patch backports [React Native #57576](https://github.com/react/react-native/pull/57576),
which checks existing objects before assigning package UUIDs. The upstream Ruby
regression tests live in `scripts/test-ios-spm-uuids.rb`, run with the Ruby environment used by CocoaPods.

Expo autolinking 57.0.13 also switches from sequential to random UUIDs after the Podfile hooks,
but keeps the old generator's queued UUIDs. The `expo-modules-autolinking@57.0.13` patch clears that
queue before Expo adds build phases. Without it, a queued ID can overwrite a configuration list
and Xcode reports `PBXShellScriptBuildPhase` where it expects `XCConfigurationList`.

Keep Clerk's `spm_dependency` intact. Removing it makes the project readable but prevents ClerkKit
from compiling. After changing either patch, run `bun install` and `bun run native:sync ios`, then
verify both project loading and a device build. Recheck these patches when upgrading their packages.
