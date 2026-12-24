# Releases

How Vescape versions, notes, and Android releases work.

## Release notes: two tiers

| Tier                                   | Where                                      | Audience     | Authoring                                                    |
| -------------------------------------- | ------------------------------------------ | ------------ | ------------------------------------------------------------ |
| Version notes `release-notes/X.Y.Z.md` | Bundled into the app ("what's new" screen) | Riders       | Codex draft, hand-curated, `New / Improved / Fixed` sections |
| Patch notes                            | GitHub Release body per `vX.Y.Z`           | Devs/testers | Codex-refined commit log, no curation                        |

One file per marketing version, covering only that version. Codex drafts it from the diff between
the previous release tag and the candidate, so a patch's notes describe the patch: nothing else.

A shipped version's notes are **never rewritten**: the copy riders read stays the copy they read.
Late outcomes belong in the next version's file.

The app lists every version at or below the installed one, newest first.

## Tags and GitHub Releases

- Every version that passes an internal build gets an immutable tag `vX.Y.Z` on its build's `source_sha`, plus a GitHub **prerelease** with codex-generated patch notes. The CLI creates both after the internal workflow succeeds (workflows stay `contents: read`).
- **Prerelease flag = not on production yet.** A version that fails Open just stays a prerelease forever; the fix ships as the next patch.
- Production promote validates the version's notes file exists at the exact source SHA, then flips the existing Release to full + latest. It creates nothing new.
- A version that fails the internal build gets no tag: the number is burned, nothing is visible.

## Checks before release

Preparing a version starts with a checklist, all on by default:

| Check         | Runs                                             | Unchecked |
| ------------- | ------------------------------------------------ | --------- |
| Storage tests | `bun run test:persistence`                       | Skipped   |
| Android E2E   | `bun run e2e:smoke --platform android`, emulator | Skipped   |
| iOS E2E       | `bun run e2e:smoke --platform ios`, simulator    | Skipped   |

- They run on the releaser's Mac, after the version and notes are written and before the release
  commit exists. A failure commits and pushes nothing, so no version is burned. The version bump and
  notes stay in the working tree: commit a fix, then prepare the same version again to resume.
- E2E wipes the production app's data on the chosen device, so only emulators and simulators are offered.
- Files, the staged source, or HEAD changing during the checks stops the release. Do not work in the
  same checkout meanwhile.
- The release commit records each result as a trailer (`Storage-Contracts`, `Android-E2E`, `iOS-E2E`):
  `passed <tree>` or `skipped` (`skipped <tree>` for `Storage-Contracts`). Both release workflows
  skip the macOS storage job when `Storage-Contracts` records `passed <tree>` or `skipped <tree>`
  for the commit's own tree and write that status (`passed` or `skipped`) into the release manifest.
  Amending or rebasing invalidates the trailer so the macOS job runs again. Workflows also reuse a
  successful `passed` iOS release manifest for the same commit (never a `skipped` one).

## Lifecycle example

```text
prod = 1.0.3

prepare  → minor → 1.1.0, draft release-notes/1.1.0.md (or skip)
internal → build fails → no tag
prepare  → patch → 1.1.1, draft release-notes/1.1.1.md from 1.0.3..HEAD
internal → success → tag v1.1.1 + GH prerelease
promote  → open track (soak)
prepare  → patch → 1.1.2, draft release-notes/1.1.2.md from v1.1.1..HEAD
internal → success → tag v1.1.2 + prerelease
promote  → open → production
           validates 1.1.2.md, flips v1.1.2 to latest
```

## Released App Versions

The server's App Status `latest` is not hand-edited. Once a version reaches production, this
repository records that marketing version on the server: the store credentials stay here, and no
Play or App Store Connect key ever reaches the server
(`../vescape-server/docs/adr/0012-released-app-versions-are-pushed-not-polled.md`).

A recorded version is **pending**: it prompts no Rider. Store review and propagation make the
moment a store actually serves a build unknowable from here, so the owner confirms it:

1. A workflow records the version as pending.
2. The store starts serving the build.
3. The owner activates the version in the Admin panel (one switch).
4. App Status advertises it right away, and the app shows the Update Warning.

- **Android**: recorded automatically at the end of `promote-production.yml`, after Play
  succeeds. A failed push does not fail the release.
- **iOS**: recorded manually. Nothing here releases to the App Store: `fastlane ios release`
  ships to TestFlight and stages a draft, and a human hits Release in App Store Connect. Run
  **Record Released App Version** from the Actions tab for that version.
- **Retry**: the same **Record Released App Version** workflow re-records a version whose
  automatic Android push failed. It only accepts a version tagged on `main`.

The server reports the **lowest** version across the platforms activated so far, so a Rider is
never told to update to a build their store does not have yet. That also means iOS lagging
behind holds `latest` back until it is activated, which is the point.

Needs the `VESCAPE_INTERNAL_API_KEY` Actions secret in this repository: a key with the `releases`
scope, issued in **Admin Panel → Internal API keys**. Give the workflows their own key, so revoking
another one does not stop releases from being recorded. A `401` means the key was revoked or lacks
the scope.

## Production rollout

Every production promotion goes to 100% at once. Staged rollout (percentages, halt, resume,
advance) was removed deliberately; the only production operations are `promote` and `status`.

## Android signing

Play App Signing is on: Google holds the app signing key and re-signs every install, so the key
CI uses is only the **upload key**. Replacing the upload key never affects installed apps, updates,
Clerk (it trusts the app signing key and the debug keystore), or the Wear Data Layer pairing.

- **Where the key lives**: the Bitwarden secure note "Vescape Android upload keystore" is the only
  durable copy: keystore as base64, password, alias, SHA-256, and restore steps. GitHub secrets are
  write-only and cannot serve as a backup.
- **Secrets**: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD`
  (same value, PKCS12), `ANDROID_KEY_ALIAS`. Set them from files or stdin
  (`gh secret set NAME < file`), never as command arguments.
- **Secrets never go on a command line**: the repository and its Actions logs are public, and
  GitHub masks only the exact secret string, so a shell-escaped copy (`\!`) prints in clear.
  `release-android.yml` hands signing values to Gradle as `ORG_GRADLE_PROJECT_*` environment
  variables, and the `build_internal` lane passes only version numbers as `-P` properties.
- **Lost or exposed upload key**: Play Console → App integrity → App signing → **Request reset**,
  with the new key's `.pem` certificate (`keytool -export -rfc`). Only the account owner can request
  it. The old key keeps working until the new one becomes valid at the time Play shows, then stops;
  switch the four secrets right after that time and avoid Android releases in between.

## iOS signing

`fastlane ios release` signs on CI with `match` in read-only mode (`CI=true`): certificates and
profiles come from the private certs repo, App Store Connect auth is the API key, and no Apple ID
is needed. `setup_ci` alone does not give `match` the keychain password, so the lane creates an
unlocked keychain first. Expo prebuild writes manual signing with an empty
`PROVISIONING_PROFILE_SPECIFIER`, so the lane sets each target's profile itself and fails when one
is missing: read-only `match` never creates a profile, and an unsigned target only fails at export.
The watchOS Mirror is embedded in the phone IPA and needs its own App Store profile, like the phone
and widget. `CFBundleVersion` is the workflow's run number. TestFlight external testing needs
"What to Test" notes, taken from the version's rider-facing notes (capped at 4000 characters), and
waits for processing (~10–20 min). The lane then stages an App Store draft with `precheck` off:
precheck cannot inspect in-app purchases with an API key, and a draft is not submitted.

## Pieces

- `scripts/release/`: release CLI (`prepare`, internal dispatch, promote, production status).
- `scripts/release/checks.ts`: the checks that run before a release commit.
- `scripts/release/releasedVersion.ts`: records a version on the server as pending.
- `scripts/release-notes/`: codex authoring, validation, and the bundler that compiles `release-notes/*.md` into `src/modules/release/generated/releaseNotes.ts`.
- `.github/workflows/release-android.yml`: internal build + Play upload from an immutable commit.
  The Wear upload runs after the phone upload: Play allows one active edit per app, so parallel
  uploads delete each other's edit.
- `.github/workflows/promote-open.yml`, `promote-production.yml`: track promotion.
- `.github/workflows/record-released-version.yml`: manual pending Released App Version push
  (iOS, and the Android retry path).
