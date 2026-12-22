# Issue tracker: GitHub

Specs and tickets for this repo live as GitHub issues. This is a private repo, so use the authenticated `gh` CLI from inside the local clone for all issue operations. Do not fetch GitHub issue pages over plain HTTP.

## Conventions

- **Create an issue**: `gh issue create --title "..." --type <Bug|Feature|Task|Spec> --body "..."`. Use a heredoc for multi-line bodies.
- **Read an issue**: `gh issue view <number> --json number,title,body,state,issueType,labels,assignees,comments,url --jq '.'`. Prefer JSON output because plain `gh issue view --comments` can produce empty formatted output in non-interactive agent shells.
- **List issues**: `gh issue list --state open --json number,title,body,issueType,labels,comments --jq '[.[] | {number, title, type: .issueType.name, body, labels: [.labels[].name], comments: [.comments[].body]}]'` with appropriate `--type`, `--label`, and `--state` filters.
- **Set / change issue type**: `gh issue edit <number> --type <Bug|Feature|Task|Spec>` / `gh issue edit <number> --remove-type`
- **Make an issue a sub-issue of a parent**: `gh issue create --parent <parent> ...`, or `gh issue edit <parent> --add-sub-issue <child>` afterwards (`gh` 2.94+). Older `gh`: `gh api --method POST repos/<owner>/<repo>/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>` (database id, as in **Blocking** below). Without sub-issues, put `Part of #<parent>` at the top of the child body.
- **Blocking**: GitHub's **native issue dependencies**, the canonical, UI-visible representation. Add an edge with `gh issue create --blocked-by <n>,<n> ...` or `gh issue edit <child> --add-blocked-by <blocker>` (`gh` 2.94+). Older `gh`: `gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`, where `<blocker-db-id>` is the blocker's numeric **database id** (`gh api repos/<owner>/<repo>/issues/<n> --jq .id`, _not_ the `#number` or `node_id`). Where dependencies aren't available, fall back to a `Blocked by: #<n>, #<n>` line at the top of the child body. A ticket is unblocked when every blocker is closed.
- **Count open blockers**: `gh api repos/<owner>/<repo>/issues/<n> --jq .issue_dependencies_summary.blocked_by` (open blockers only; 0 means startable). `gh issue view <n> --json blockedBy` also lists closed blockers, so filter it: `--jq '[.blockedBy.nodes[] | select(.state == "OPEN")] | length'`.
- **Comment on an issue**: `gh issue comment <number> --body "..."`
- **Apply / remove labels**: `gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **Create a label**: choose its color from the Area label colors policy below, then run `gh label create "area:<slug>" --description "<short area description>" --color "<hex>"`
- **Close**: post the explanation with `gh issue comment <number> --body "..."`, then `gh issue close <number>`. On an already-closed issue, `gh issue close --comment` drops the comment and still exits 0.

Infer the repo from `git remote -v`; `gh` does this automatically when run inside a clone.

Do not recreate unused GitHub default labels: `documentation`, `duplicate`, `good first issue`, `help wanted`, `invalid`, or `question`. Use the documented `area:*`, `complexity:*`, and triage vocabulary instead. Keep purpose-built operational labels only when a repository workflow consumes them.

## When a skill says "publish to the issue tracker"

Create a GitHub issue in `vescape-app/vescape`.

## Spec issues

When publishing a spec, create a GitHub issue with `--type Spec` whose title starts with `[Spec][<Area>] `.

Example:

```text
[Spec][History] Ride export
```

Keep titles short: prefixes plus a 2-5 word noun phrase.

## Ticket titles

When publishing implementation tickets from a spec, keep the same area prefix and include the approved slice number:

```text
[<Area>] <number> - <Short verb phrase>
```

Example:

```text
[History] 1 - Export ride file
```

Use the slice number from the approved breakdown, not the GitHub issue number. Publish dependent tickets sequentially so blocker references use real issue numbers.

Include a `## Likely files` section in each implementation ticket. List repo-relative paths that are probably useful starting points for an AFK agent, with one short reason per path:

```markdown
## Likely files

- `src/modules/tune/lib/readConfig.ts` - existing tune config read flow
- `modules/vescape-core/ios/VescapeCoreModule.swift` - native VESC bridge entrypoint
```

Treat these as navigational hints, not a complete file list or ownership boundary. Keep the section small, normally 3-8 paths. Use codebase evidence from local exploration; if the relevant files cannot be narrowed confidently, say what area to inspect first instead of inventing paths.

## App-area labels

Use one or more app-area labels for filtering. Pick by what the work touches, not by the closest-sounding description; if no label fits, add a new one (below) instead of stretching an existing one.

| Area label           | Title prefix     | Use for                                                                                                                     |
| -------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `area:history`       | `[History]`      | ride history, sessions, buckets, graphs                                                                                     |
| `area:sanitizers`    | `[Sanitizers]`   | metric sanitizers and exclusions                                                                                            |
| `area:map`           | `[Map]`          | maps, routes, GPS display                                                                                                   |
| `area:weather`       | `[Weather]`      | weather data and UI                                                                                                         |
| `area:core`          | `[Core]`         | native core (BLE, VESC protocol, board session), app shell, storage, lifecycle, infra                                       |
| `area:server`        | `[Server]`       | Vescape backend APIs, relay behavior, server policy, and deployment-facing contracts                                        |
| `area:board`         | `[Board]`        | board profiles, board table/settings                                                                                        |
| `area:accessories`   | `[Accessories]`  | accessory discovery, protocol, configuration, and Board bindings                                                            |
| `area:telemetry`     | `[Telemetry]`    | live telemetry ingest/display                                                                                               |
| `area:tunes`         | `[Tunes]`        | VESC tune read/write flows                                                                                                  |
| `area:alerts`        | `[Alerts]`       | alert rules, alert feedback, audio/TTS                                                                                      |
| `area:battery`       | `[Battery]`      | battery config, SoC estimation, voltage compensation                                                                        |
| `area:tech`          | `[Tech]`         | internal refactor, tech upgrades, no user-visible behavior change                                                           |
| `area:design`        | `[Design]`       | design system, theme, color tokens, and visual conventions                                                                  |
| `area:ios`           | `[iOS]`          | iOS-only work: the iOS platform port and iOS-specific native code. Not for cross-platform work that merely also touches iOS |
| `area:watch`         | `[Watch]`        | Watch Mirror, live telemetry on the wrist and alert playback, Wear OS / watchOS companions                                  |
| `area:ride-together` | `[RideTogether]` | Ride Together, live shared rides, Rider presence, nearby discovery, relay server, social panel                              |
| `area:legal-mode`    | `[Legal Mode]`   | Legal Mode UI, jurisdiction speed defaults, speed-warning alerts, and legal board constraints                               |
| `area:warnings`      | `[Warnings]`     | Board Warnings: app-authored condition detection, warning registry, rider-facing warnings                                   |
| `area:diagnostics`   | `[Diagnostics]`  | Debug Recordings, replay tooling, Diagnostic Events, dev-mode debugging surfaces                                            |
| `area:auth`          | `[Auth]`         | Clerk sessions, native Device Tokens, credential lifecycle, and endpoint caller policy                                      |
| `area:release`       | `[Release]`      | release automation, Play tracks, versioning, release notes, and GitHub Releases                                             |
| `area:assets`        | `[Assets]`       | hosted media, image normalization, upload state, and remote Asset references                                                |
| `area:e2e`           | `[E2E]`          | Maestro E2E flows, screenshot capture tooling, device fixtures and presets                                                  |
| `area:navigation`    | `[Navigation]`   | Navigation, path to a Direction Point, Navigation Profile, and the rider-facing route line                                  |
| `area:board-config`  | `[Board Config]` | Board Config Values: full board config decode, per-session cache, and its consumers                                         |
| `area:pin-lock`      | `[PIN Lock]`     | VESC PIN write-lock: capability probe, PIN on Board Link, unlock-wrapped firmware commands                                  |
| `area:gps`           | `[GPS]`          | GPS Fixes, Ride Track, location lifetime, precision and phase reporting                                                     |
| `area:sync`          | `[Sync]`         | ride history backup, sync cursors, Sync Actions, and native uploader                                                        |
| `area:community`     | `[Community]`    | community links and surfaces: Discord, socials, website contact                                                             |

When a spec or ticket-planning skill creates or starts using a new app-area label, update this table in the same turn. Add the label, title prefix, and a short "Use for" description so future specs and implementation tickets can reuse the prefix consistently.

If a user writes a typo for a known area, normalize it in metadata. For example, use `area:sanitizers` and `[Sanitizers]` for `sanatizers`.

### Area label colors

Area-label color communicates implementation hazard, not product identity:

| Color  | Hex      | Labels                                             |
| ------ | -------- | -------------------------------------------------- |
| Red    | `B60205` | `area:native`, `area:auth`, `area:db`, `area:core` |
| Purple | `5319E7` | `area:server`, `area:sync`                         |
| Gray   | `6E7781` | Every other `area:*` label                         |

When creating a new `area:*` label, use gray unless it belongs to an explicitly approved hazard or server grouping. Do not introduce a new area color ad hoc. If a label changes category, update both GitHub and this policy in the same turn. When an issue carries `area:native` or `area:db`, expect native rebuilds and/or storage migrations, factor that into the agent brief and complexity rating.

## Triage labels

Every triaged issue carries one state label (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, or `wontfix`) and one GitHub Issue Type (below). Map canonical triage category roles to Issue Types: `bug` -> `Bug`, `enhancement` -> `Feature` (or `Spec` / `Task` when more specific).

## Issue types

Every issue carries one org-level GitHub Issue Type (`--type <Name>`). These are orthogonal to `area:*`, `complexity:*`, and triage state labels.

| Type      | Use for                                                              |
| --------- | -------------------------------------------------------------------- |
| `Bug`     | Something is broken: crashes, hangs, wrong behavior in shipped code  |
| `Feature` | A feature request, idea, or new functionality                        |
| `Task`    | A specific piece of work, implementation slice, or engineering chore |
| `Spec`    | A feature specification or design plan (`[Spec][<Area>]`)            |

Do not create or apply kind or priority labels (`bug`, `🐛🐞🐜🐝🪲 BUG!!!`, `enhancement`, `nice-to-have`, `very-important`).

```sh
gh issue create --type Bug --title "..." --body "..."
gh issue edit <number> --type Bug
gh issue list --type Bug --state open
```

## Complexity labels

Every implementation issue must have exactly one complexity label. Complexity reflects **risk and precision needed**, not size. A 5-line native pipeline change can be `complexity:high`; a 100-line UI component can be `complexity:low`.

| Label               | When to use                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `complexity:low`    | Routine changes with a clear solution and easy checks. Can touch multiple files or platforms when following existing patterns. |
| `complexity:medium` | Moderate integration surface, needs care but not safety-critical                                                               |
| `complexity:high`   | Critical paths, subtle correctness, native pipelines, data integrity                                                           |
