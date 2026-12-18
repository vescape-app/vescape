---
name: deploy
description: Inspect changes across all Vescape repositories, run a shipping recap and pre-flight safety audit (migrations, Postgres backup, Railway env vars, bucket CORS, CI), and deploy server/admin/web to production on Railway. Use when the user invokes `/deploy` or asks to merge and deploy a feature or `dev` to production.
requires:
  bins: ['git', 'gh', 'railway', 'curl']
---

# Deploy Vescape

Coordinate cross-repo merges and Railway production deploys across `vescape-server` (`API` + `Admin`), `vescape-web` (`Web`), and companion `vescape` (mobile app) feature branches.

## Branch & release model

All three repos use **`dev`** as the default integration branch (`feature → dev`):

| Repo                | PR target | Production deploy                      | Notes                                                                          |
| ------------------- | --------- | -------------------------------------- | ------------------------------------------------------------------------------ |
| `../vescape-server` | `dev`     | `dev → main` (Railway `API` & `Admin`) | Migrations run automatically on `API` boot                                     |
| `../vescape-web`    | `dev`     | `dev → main` (Railway `Web`)           | Deploy **after** `vescape-server` when new API routes are used                 |
| `../vescape`        | `dev`     | **Not deployed here**                  | App releases are separate — just remind the user not to forget the app release |

## 1. Detect mode and scope

Check the current branch and status across all three sibling repos (`../vescape`, `../vescape-server`, `../vescape-web`), fetching `origin` in each first:

- **Feature mode** (invoked while checked out on a feature branch `<branch>` that is neither `dev` nor `main`):
  - Find every sibling repo that has `<branch>` or an open PR for `<branch>`.
  - Flag any dirty working tree, uncommitted changes, or unpushed commits before proceeding.
  - Also check `origin/main..origin/dev` in `vescape-server` and `vescape-web`: if unrelated commits are already sitting on `dev`, call them out explicitly because merging `dev → main` ships them too.
- **`dev` mode** (invoked on `dev` or `main`):
  - Inspect `origin/main..origin/dev` in `vescape-server` and `vescape-web`.
  - Do not deploy or release `vescape` (the mobile app); just check whether `vescape` has unreleased changes since its latest GitHub release (`gh api repos/vescape-app/vescape/releases/latest --jq .tag_name`) so you can remind the user not to forget the app release.

If nothing is ahead of production in any deployable repo, report that and stop.

## 2. Shipping recap (`ship-recap` style)

Before touching any branch or Railway service, summarize **what is actually shipping** in plain product bullets per repo (grouped features/fixes, no commit-by-commit narration or hashes unless needed):

- `vescape-server`: `origin/main..origin/<target>`
- `vescape-web`: `origin/main..origin/<target>`
- `vescape` (when included in feature mode): `origin/dev..origin/<feature>` (merging to `dev` only)

Include a short warning if any participating repo has dirty local edits that are excluded.

## 3. Pre-flight safety audit

Run all checks below before asking for confirmation. **Never print secret values.**

### A. CI checks

- Run `gh pr checks` on every open PR to be merged.
- Refuse to merge red checks. If checks are still running, tell the user which jobs are pending (use PR watch tools when available instead of polling loops).

### B. Database migrations & backup trigger (`vescape-server`)

- Inspect new or changed files under `src/db/migrations/` compared to `origin/main`.
- Classify each migration:
  - **Additive (safe)**: `CREATE TABLE`, `ADD COLUMN ... DEFAULT` / nullable, `CREATE INDEX CONCURRENTLY`, new check constraints on empty tables.
  - **Fragile / destructive**: `DROP TABLE/COLUMN/CONSTRAINT`, `ALTER COLUMN TYPE`, `RENAME`, `TRUNCATE`, `DELETE`/`UPDATE` data rewrites, `NOT NULL` without a default, non-concurrent index on large existing tables, foreign-key or primary-key rewrites, or edits to `src/db/migrate.ts`.
- If **any fragile migration** is present (or the user asks for a backup), plan an **on-demand Postgres backup** on Railway (`pg-backup` service → `Backups` bucket) **before** merging `vescape-server` to `main`.

### C. Environment variables parity

- Diff `.env.example` (in `vescape-server`, `vescape-server/admin`, and `vescape-web`) against `origin/main` to spot newly added variables.
- Compare variable **names only** against live Railway services (never print values):
  ```bash
  railway variable list --service API --kv | cut -d= -f1
  railway variable list --service Admin --kv | cut -d= -f1
  railway variable list --service Web --kv | cut -d= -f1
  ```
- Flag any missing required variable on `API`, `Admin`, or `Web` (use `--skip-deploys` when setting vars ahead of a merge so each service deploys once).

### D. Infra, bucket, and wire compatibility

Check the diff for:

- **S3 / `Files` bucket rules**: new browser direct-upload origins/methods (verify `GetBucketCors` / apply `PutBucketCors` if needed).
- **`CORS_ORIGINS`**, **Clerk webhooks**, **new Internal API key scopes** (`ADR-0020`), or **`Dockerfile` / `railway.json`** changes.
- **Mobile backwards compatibility**: if a server wire change could break installed app versions, flag whether `config/appStatus.ts` needs a minimum-version update.

## 4. Confirmation gate

Always present a concise pre-deploy plan and wait for user approval before mutating GitHub branches, Railway variables/buckets, or production deploys:

1. Shipping recap (per repo, including any pre-existing `dev` commits).
2. Migrations found + whether `pg-backup` will run first.
3. Missing env vars or bucket/infra changes to apply.
4. Exact merge & deploy sequence.

## 5. Execute in safe order

Once approved, execute strictly in this order:

1. **Backup first (when fragile migrations exist)**:
   - Record the latest `pg-backup` deployment ID, trigger an on-demand run (`railway service redeploy --service pg-backup`), wait for `SUCCESS`, and verify in `railway logs --service pg-backup`. Stop if the backup fails.
2. **Pre-deploy Railway config** (if needed):
   - Set missing service vars with `railway variable set --service <svc> --skip-deploys ...` (pass values in-process without echoing them).
   - Apply any required `Files` bucket CORS update and verify `OPTIONS` preflight.
3. **Record rollback anchors**:
   - Note the current `SUCCESS` deployment IDs for `API`, `Admin`, and `Web` via `railway deployment list --service <svc> --limit 1`.
4. **Deploy `vescape-server` first (`API` + `Admin`)**:
   - In feature mode: merge the `vescape-server` PR into `dev` (`gh pr merge --merge --delete-branch`).
   - Fast-forward/merge `origin/dev` into `main` and push `origin main`.
   - Confirm Railway `API` and `Admin` deployments reach `SUCCESS`.
   - Check `railway logs --service API --deployment <id> --lines 40` for `Applied migrations: ...` and clean startup (`Vescape API listening`).
   - Smoke-check `https://api.vescape.app/health` (`200`), `https://admin.vescape.app` (`200`), and any newly added endpoint.
5. **Deploy `vescape-web` second (`Web`)**:
   - Only proceed once `API` is healthy.
   - In feature mode: merge the `vescape-web` PR into `dev` (`gh pr merge --merge --delete-branch`).
   - Merge `origin/dev` into `main` and push `origin main`.
   - Confirm Railway `Web` deployment reaches `SUCCESS`.
   - Smoke-check `https://vescape.app` and any new routes (`200`).
6. **Merge `vescape` PR to `dev` (feature mode only, never release the app)**:
   - If a companion `vescape` PR is part of the feature and its CI is green, merge it into `dev`.
   - **Never release the mobile app or merge `vescape` `dev → main`** — only remind the user at the end not to forget about the app release.

## 6. Failure & rollback

- If any Railway deploy fails or fails health checks, immediately pull its build/runtime logs (`railway logs --service <svc> --deployment <id>`) and report the root cause.
- Do not proceed to `vescape-web` if `vescape-server` failed.
- Offer to redeploy the recorded previous `SUCCESS` deployment ID (`railway deployment redeploy <prev-id> --service <svc>`). Remind the user that SQL migrations are forward-only (restore from the pre-deploy `pg-backup` snapshot only if schema/data rollback is needed).

## 7. Wrap up

- Leave local checkouts clean on `dev` (pulled up to date with `origin/dev`).
- List any manual post-deploy actions (e.g., issuing a new Internal API key in Admin Panel, closing tracking GitHub spec issues) and remind the user not to forget about the mobile app release if `vescape` has unreleased changes.
