---
name: e2e
description: Run and debug this repo's Maestro E2E tests. Use when user invokes `/e2e`, asks to run E2E tests, mentions Maestro flows, or wants Android end-to-end validation.
---

# E2E

Fast loop for local Android Maestro flows. Goal: agents can run E2E often without rebuilding or dumping giant logs.

## Defaults

- Use `bun` for repo scripts.
- Default command:

```sh
zsh -lc 'bun run e2e'
```

- `bun run e2e` opens the shared workflow picker. Enter selects all: native smoke → phone flows →
  UI components → watch telemetry → Public Ride, sequentially on one selected phone and Wear pair.
- Non-interactive runs default to all. Use `--all --device <phone AVD> --watch <Wear AVD>` to skip
  prompts, or `--suite phone|ui|smoke|watch|public-ride` to select one workflow.
- `bun run e2e --flow connect-board` selects one Virtual Hub phone flow (or a UI flow from `e2e/flows/ui/`).
- The watch and Public Ride suites require paired Google Play AVDs. Public Ride E2E requires
  `../vescape-server` with dependencies installed, or a checkout set via `PUBLIC_RIDE_SERVER_DIR`.
  Initial Wear companion pairing may need manual interaction.
- Each workflow prepares the current build. Dev suites own Metro. The Public Ride suite also owns a local relay.
  Shared teardown stops owned processes and removes temporary reverse listeners on success,
  failure, and cancellation. Existing Metro and unrelated tunnels stay intact.
- `bun run e2e:run --device <phone>` reruns public Virtual Hub phone flows (or `--suite ui` for UI
  showcase flows) against an already prepared dev build and Metro. `--flow <name>` narrows that rerun.
  It does not run smoke, watch, or Public Ride.
- Helper flows start with `_` and are excluded from suite runs.
- `bun run e2e:smoke` remains the standalone fixture-backed native suite. It restores the database and
  replays a recording through the native telemetry pipeline in a Release build.
- `bun run e2e:watch` owns its Metro, rebuilds both apps, and checks changing live wrist telemetry.
- See `bun run e2e --help` and `e2e/README.md` for flags, prerequisites, and suite boundaries.
- Keep project code clean: do not patch `package.json` or source files to solve local tool/env problems.

## Fast Loop

1. Check a device exists only if state unknown:

```sh
adb devices
```

2. Run E2E:

```sh
zsh -lc 'bun run e2e'
```

3. On failure, rerun only the smallest needed command. Do not run full `check`.

## App State

Most public phone flows clear app state through `_launch.yaml`. Component and tune editor checks
reuse the app already opened by setup.

The package comes from `src/config/appVariant.ts` (`app.vescape.dev` for development). The launch helper waits for the dev-client launcher, then opens the intended Metro URL directly.

Expected Virtual Hub board:

```txt
E2E VESC Board
```

Expected created board:

```txt
E2E Board
```

## Rebuild Only When Needed

For a fast rerun, use `bun run e2e:run` with the installed development app while Metro,
Virtual Hub, and the fixture server are still running. Set `E2E_METRO_PORT` when Metro uses
a port other than 8081. Run `bun run e2e --suite phone` to prepare a fresh session.

## Efficient Failure Triage

- Device missing -> use the shared picker to boot an available AVD, or connect a phone.
- App not installed/stale -> rerun `bun run e2e --suite phone` for phone setup, or the affected suite.
- Dev-client server screen stuck -> confirm Metro/app run state; last good step matters.
- Virtual Board missing -> check the hub URL and ADB reverse listeners.
- Assertion failure -> report failed assertion, last completed Maestro step, screenshot path if Maestro provides one.
- Tool/env missing -> fix shell/agent env outside repo; do not change project code.

## Agent Reporting

Report compactly:

```txt
E2E: pass|fail
Command: zsh -lc 'bun run e2e'
Last step: <last completed Maestro step>
Failure: <one-line exact blocker/assertion>
Next: <smallest action>
```

Include only key logs: failing line, last 5-10 Maestro steps, screenshot/video path if present.
