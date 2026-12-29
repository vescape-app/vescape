# Agent Guidelines

## Package Manager

Always use **bun** for all package management and script execution:

- Install dependencies: `bun install`
- Add packages: `bun add <package>`
- Remove packages: `bun remove <package>`
- Run scripts: `bun run <script>`
- Execute binaries: `bunx <binary>`
- Run tests: `bun test`

Do **not** use `npm`, `yarn`, `npx`, or `pnpm`.

## Formatter

Use **`bun fmt`** (`bun run format`) for repository formatting; its config is the `[fmt]` section
of `bunfig.toml`. Do not run Prettier or oxfmt, or apply their rewrites; they rewrite the style
globally and cause `Formatter mismatch caught: Prettier rewrote style globally`.

## Verification Budget

Lefthook `pre-commit` already runs fmt, `ts`, lint, knip, and tests on staged files. Don't
re-run `bun run check` after every edit. It is wasteful.

- Big refactor, rename, move, deletion → `bun run ts` (+ `bun knip` after deletions).
- Real logic change with tests → `bun test <path>`, that path only.
- Check failed → re-run that one check until green.
- Small edits (copy, style, props, docs) → nothing, let the hook catch it.
- UI color or appearance edits → run `bun run theme:colors:check` immediately after the edit, before staging or committing. Fix its findings before broader checks.

Narrow command over full `bun run check`.

## Git Branch Names

Do **not** add generated prefixes to branch names, including agent/tool names like `codex/`,
`claude/`, `agent/`, or similar.

- Use clean feature branch names, e.g. `battery-bms-diagnostics`.
- Only add a prefix when the user explicitly asks for that exact prefix.

## Worktrees

Create a git worktree only when asked, or ask first; this includes subagent worktree isolation.
Each checkout takes gigabytes of disk.

## Environment Fixes

Do not fix local machine, shell, PATH, Java, Android SDK, Maestro, or other CLI/tooling environment problems in project code, package scripts, Expo config, or source files.

- Fix user or agent environment files instead, such as shell rc/profile files.
- Keep project scripts portable and free of machine-specific paths.
- If a tool is missing from non-interactive shells, repair the shell/agent environment, not `package.json`.

## Device UI Verification

Never use the already-installed production/release app as evidence for local JS or TypeScript UI
changes. `adb shell am start`, `monkey`, and deep links only launch whichever bundle is already
installed; they do not prove that the app contains the current working tree.

- Before taking a verification screenshot, confirm that the launched app is the development build
  attached to the current Metro server and current workspace bundle.
- If that cannot be confirmed, report that the installed build is stale and do not draw conclusions
  about the local UI from it.
- A release APK has its JS bundled at build time. Rebuild and reinstall it before using it to verify
  any JS or TypeScript change.

## Architecture Discipline

Keep the architecture sharp:

- Native owns durable truth and long-lived work; JS renders state and sends intents.
- Threading contracts are code, not comments: `@MainThread`/`@WorkerThread`/`@BinderThread`/`@AnyThread` on Android (checked by `bun run lint:android`), `@MainActor`/`Sendable` in Swift. Put units in identifiers (`atMs`, `bearingDeg`, `speedKmh`) except bridge, wire and persistence keys.
- Prefer clear architecture over compatibility, shortcuts, or hidden assumptions.
- Remove unused code! Not keep dead code for later.
- No duplicate code! We do not want to repeat ourselves.
- Do not add tests for trivial predicates. Add tests for meaningful behavior, edge cases, contracts, or regressions.
- New Board Warning detectors must add their kind to `docs/board-warnings.md` (the kinds catalog) alongside the `BoardWarningKind` slug.
- **Breakers** (`docs/breakers.md`) are rare, temporary scaffolding: decide during planning whether a major or risky capability warrants one, never add one unasked during implementation, and skip them for simple features or changes where gating hurts code quality.
- Schema migrations stay SQL (set-based copies are fine). Converting existing data row by row (decode, recompute, verify, fetch) is a Maintenance Job in `MAINTENANCE_JOBS` (`docs/history.md` § Maintenance Jobs), never migration code or a new `MaintenanceRunner` path; readers must accept both storage shapes until the job finishes so an incomplete job never hides data.
- All other background database work (rebuilds, backfills, retention clean-up) is a Maintenance Job too, so it shows on the Maintenance list; clean-up is a step in the `cleanup` job.

## Writing Style

Never write em dashes: not in UI text, errors, logs, comments, docs, skills, release notes, commits,
PRs, or issues. Use a comma, colon, period, or parentheses.
The one exception is the empty-value placeholder. Reuse the existing constant (`DASH` in
`src/helpers/format.ts`, `UnitPresentation` in native code), never a new literal. `bun run lint`
enforces this for TS.

## Code Comments

Source carries no ordinary comments. Rationale that outlives the change goes in `docs/` or an ADR;
everything else belongs in the commit message. Only machine-meaningful lines stay: `@parity`,
`@platform-diff` and `@legacy-float` paragraphs, `TODO(<platform> parity):`,
`intentional-suppression: <reason>`, compiler/linter directives, and JSDoc `@type` in `.js` config.
`bun run comments:check` enforces this (pre-commit on staged content, and CI); generated files are
excluded by explicit path in `scripts/check-comments.ts`. Shell scripts have no reliable comment
lexer there and are not scanned; keep them free of comments by hand.

The rule covers code: TS/JS, Swift, Kotlin, Gradle, Python and Ruby scripts. Config files (YAML
workflows and Maestro flows, XML manifests and resources, plists, `.gitignore`, env files, fastlane,
podspec) are not scanned and may keep comments that explain what the format cannot express.

## Parity

`@parity` links code that must stay in sync across implementations. It is a navigation contract: a tag is a
promise that the peer is inspected before the edit is finished.

Format: `@parity /repo-root/path-to-peer`, optionally suffixed with a backtick-quoted symbol name when the
link is narrower than the whole file:

```
@parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt
@parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `frontendActive`
```

### Native ↔ native (iOS ↔ Android)

When both platforms implement the same capability, tag both sides: the pair is bidirectional.

- Tag near the module/class/function entry point on both platform implementations.
- Keep native API, event names, payload shapes, errors, lifecycle, threading, persistence, and unsupported-platform behavior aligned.
- Use `@platform-diff <reason>` next to the `@parity` tag only for intentional, accepted long-term platform differences.
- Do not add `@parity` to Expo-generated `android/` or `ios/` root folders; use durable source under `modules/`, config plugins, or shared source inputs.
- If parity cannot be completed now, leave a `TODO(<platform> parity): <reason>`, create/follow an issue, and call out the limitation in the final response.

### TS ↔ native

TS that mirrors a native contract carries the same tag. This makes the link a triangle: TS points to both
platforms, and each platform points back to the TS peer.

Tag TS when it duplicates a native definition:

- Enums and union types mirroring native enums.
- Event names and payload/prop types crossing the bridge.
- Contract constants (keys, limits, defaults, thresholds) that native also hardcodes.
- Small logic that native re-implements (formatting, thresholds, derivations).

Rules:

- A TS node mirroring both platforms carries two `@parity` lines: one per platform.
- Back-pointers to TS belong only on the native nodes the TS actually mirrors. Do not tag native implementation internals with a TS pointer; they have no TS peer.
- No tag when there is only one definition: values passed to native at runtime, or JS-only presentation (titles, colors, formatting) native never defines. Tag the shape/keys of what crosses the bridge, not the values.
- Shared key constants (settings keys, payload keys) are covered by the container-level tag on the type/interface/file that defines them. Do not tag individual string literals.
- `@platform-diff` and `TODO(<platform> parity)` apply here identically.

## Dir layout

- `modules/vescape-core/`: the core of the app: ~50% of all code (Swift + Kotlin, roughly equal to all of `src/`). Durable native source, owns BLE transport, board session, telemetry, recording, alerts, and Refloat config. `ios/` and `android/` subtrees are peer implementations linked by `@parity`. Device-free board logic lives in `core/swift/` (`VescapeCore`) and `core/kotlin/` (`:vescape-core-jvm`, package `app.vescape.core`); `ios/` (`VescapeNative`) and `android/` are the phone host. The core must not import phone frameworks, persistence engines, Expo, or `android.*` (ADR 0064). Treat it as a first-class part of the codebase, not a native detail hanging off the JS app.
- `android/`, `ios/`: Expo-generated native folders. They are gitignored and not durable source; do not make lasting changes there. Update Expo config, modules, plugins, or source inputs instead.
- `src/modules/<feature>/`: domain code, one folder per bounded context (`board`, `battery`, `tune`, `map`, `history`, `alerts`, `weather`, `ride-together`, `ride-notices`, `settings`, `diagnostics`, `profile`, `legal`). Each module colocates its own `lib/` (pure logic), `store/` (Zustand), `hooks/`, `components/`, `constants/`, and optionally `screens/`. If code names a domain concept, it lives here. Cross-module imports are restricted to the allowlist ratchet in `src/modules/moduleBoundaries.test.ts`. Do not add edges without strong reason; multi-module cooperation belongs in `src/screens/` or `src/app/` composition.
- `src/components/`: domain-less UI kit only (`base`, `forms`, `modals`, `charts`, `controls`, `gestures`, `overlays`, `settings` primitives, `dev`, `widgets`). If a component imports domain code, it belongs in a module.
- `src/helpers/`: Single-source pure utilities (finite, id, error, format).
- `src/hooks/`: Generic React hooks only (no domain imports).
- `src/screens/`: Multi-module screen composition. No single-domain screens, no pure domain logic.
- `src/bootstrap/`: App-root wiring run once at startup (native→JS data sync).
- `src/app/`: Expo Router routes only. Thin re-exports from modules/screens.
- `src/constants/`: `theme.ts` only. `src/config/`, `src/navigation/`: static defs.

## Docs

`docs/index.md` maps every document in `docs/`: platform, protocol, features, performance, and the
agent guides. Read it before assuming something is undocumented; the rules that always apply are in
this file, the depth is there.

Root `GLOSSARY.md` holds the domain language and `docs/adr/` the decisions behind it.

Docs contain lasting reference material: agreed product behavior, current architecture, contracts,
operating procedures, and accepted decisions with their rationale. Clearly distinguish agreed but
unimplemented behavior from what the app does today. `GLOSSARY.md` is a glossary, not a feature spec.

Keep investigation notes, code-review findings, proposed implementation plans, open questions,
task checklists, and progress reports in the conversation or the relevant issue/PR. Do not add them
to `docs/` just to preserve an agent's work; only create a planning or research document when the
user explicitly requests that artifact. Existing planning files are not permission to add more.
Before editing docs, ask: will this help a future reader understand or operate the product after
this task is finished? Update the existing authoritative page instead of appending a task recap.

## React Native

React Native UI conventions, including adaptive color selection, resolution, and icon usage, live in `docs/agents/react.md`. Read its Colors section before changing UI colors or appearance behavior.
Skia canvas rules (gesture frame cost, transform-only animation, worklet and repaint traps) live in `docs/agents/skia.md`.
Visual design language (colors, layout, typography) lives in `docs/design.md`.
Clerk production authentication setup and Android email-link debugging live in `docs/agents/clerk-auth.md`.
Mapbox dependency patches and their native camera semantics live in `docs/agents/mapbox-patches.md`.
Generated native state (`ios/`, `android/`, Pods) is kept in sync by `bun run ios` / `bun run android`; see `docs/agents/native-sync.md`.
Phone + Wear emulators, paired and mirroring, come from `bun run android:up`; failures and wrist checks are in `docs/agents/watch-emulators.md`.
E2E commands, failure debugging and flow-writing rules live in `e2e/README.md`. Before renaming or removing a `testID` or visible label, search `e2e/flows` for it and update the flows in the same change.
App testing without a board: `bun run virtual` serves a Virtual Board, and `bun run virtual:cli` drives it from a shell (conditions, riding, waits, wire traffic); see `docs/agents/virtual-board.md`.

When adding or changing a reusable UI component (or a new visual variant/state of one), add or update its preview in the component showcase under `src/app/settings/components/` so every component stays browsable with live controls.

## Agent skills

Shared workflow skills are sourced from `../vescape-home/skills/`. Before editing, adding, or removing any skill under `.agents/skills/`, load the `update-skills` skill (`.agents/skills/update-skills/SKILL.md`).

Before creating or updating a pull request (via `pull_request_create`, `gh`, or `/pr`), load the `pr` skill (`.agents/skills/pr/SKILL.md`, or `prep-pr` for a draft feature PR) and `.agents/skills/references/pr-description.md`.

### Issue tracker

Specs and tickets are tracked in GitHub Issues for `vescape-app/vescape`. See `docs/agents/issue-tracker.md`.

### Triage labels

Use the default five-label triage vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. Issue types (`Bug`, `Feature`, `Task`, `Spec`) and hazard area labels (`area:native`, `area:db`) live in `docs/agents/issue-tracker.md`.

### Domain docs

This is a single-context repo with root `GLOSSARY.md` and root `docs/adr/`.

- Use `GLOSSARY.md` terms when naming domain concepts in issues, code, refactors, or tests; don't drift to synonyms it avoids.
- If a change or proposal contradicts an existing ADR in `docs/adr/`, surface the conflict explicitly instead of silently overriding it.
