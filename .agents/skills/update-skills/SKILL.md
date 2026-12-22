---
name: update-skills
description: Edit, add, remove, or sync agent skills under `.agents/skills/` across the Vescape repositories while keeping shared skills sourced from `../vescape-home/skills/`. Use whenever the user asks to update, tweak, create, delete, or sync any skill or `.agents/skills/` file.
---

# Update Skills

Shared workflow skills across `vescape`, `vescape-server`, and `vescape-web` have a single source of truth: `../vescape-home/skills/`. Repo-specific skills live only in their own repository's `.agents/skills/`.

Never edit a shared skill's local copy directly: edits there will drift or get overwritten on the next sync.

## 1. Classify the skill

Check whether the skill exists in `../vescape-home/skills/`:

- **Exists in `../vescape-home/skills/<name>/`** → **shared skill**. Always edit it in `../vescape-home/skills/<name>/`, never in the current repo's `.agents/skills/<name>/`.
- **Exists only in the current repo's `.agents/skills/<name>/`** → **repo-specific skill** (e.g. `admin-ui`, `code-review`, `e2e`, `expo-module`, `wear`, `tdd`, `codebase-design`, `handoff`). Edit it directly in the current repo.
- **Creating a new skill** → decide whether it applies across Vescape repos (create in `../vescape-home/skills/<name>/`) or only this repo (create in local `.agents/skills/<name>/`). If unclear, ask the user.
- **Promoting / removing a shared skill** → move/delete it in `../vescape-home/skills/` and clean up any obsolete copy in sibling repos (`sync` only manages directories present in `skills/`).

## 2. Authoring rules for shared skills

- Keep shared skills **repo-agnostic**: no repo-specific frameworks, DB engines, folder trees, or hardcoded area tables. Delegate repo-specific rules to each repo's `AGENTS.md` and `docs/agents/issue-tracker.md`.
- Use the unified **`spec`** (`[Spec][<Area>]`) and **`ticket`** (`[<Area>] <n> - ...`) terminology.
- If a change is genuinely repo-specific, put it in that repo's `AGENTS.md`, `docs/agents/*`, or a repo-specific skill instead of branching inside a shared skill.

## 3. Sync from `vescape-home`

Pushing changes under `skills/` to `vescape-home` `main` automatically runs `.github/workflows/sync-skills.yml` (`vescape-bot[bot]`), which syncs `.agents/skills/` to `dev` in `vescape`, `vescape-server`, and `vescape-web` without touching local checkouts.

- **Default path (preferred)**: edit in `../vescape-home/skills/`, commit, and push `vescape-home` `main`. Let GitHub Actions sync the three sibling repos (no need to touch local sibling checkouts).
- **Local sync (only if you need a new symlink in `vescape-home` or immediate local copies)**: check `git -C ../<repo> status -sb` first so you do not dirty an in-progress feature branch, then run `bun run sync`.

```bash
# Sync all 3 sibling repos + vescape-home/.agents/skills symlinks locally
cd ../vescape-home && bun run sync

# Or sync specific repos only when another sibling is mid-branch
cd ../vescape-home && bun run sync -- --target vescape-server,vescape-web

# Verify zero drift
cd ../vescape-home && bun run sync:check
```

## 4. Commit, push & report

- Commit and push `vescape-home` first. Pushing `skills/` changes to `main` triggers `.github/workflows/sync-skills.yml` to sync and push `dev` across `vescape`, `vescape-server`, and `vescape-web`.
- If you used the default CI auto-sync path, stop after pushing `vescape-home` and report the pushed commit (and workflow run if checked).
- If you also ran `bun run sync` locally, stage only `.agents/skills/` and push each updated sibling (skip a sibling if it has unrelated staged work, is on a feature branch, or has unpushed commits that are not yours; let CI handle it). If a push is rejected because the remote moved, run `git pull --rebase` and push once more (never force or stash).
- If `../vescape-home` is not present on disk, stop and tell the user rather than silently editing a shared skill locally.
