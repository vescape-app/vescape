---
name: admin-reports
description: Inspect rider-submitted Problem Reports (metadata, diagnostic bundles, screenshots, ride exports, and Debug Recordings) via the read-only Internal API, and explain how to set up access when no reports-scoped key is configured. Use when the user mentions a Problem Report code (`RPT-XXXX`), invokes `/admin-reports`, asks to check rider bug reports, or wants to pull diagnostics from the Admin Panel.
requires:
  bins: ["curl"]
---

# Admin Problem Reports

Inspect **Problem Reports** submitted by riders from the Vescape app (**Settings → Report a problem**) or the web fallback (`https://vescape.app/report`).

## What lives there

- **Human UI (Admin Panel)**: `/problem-reports` lists finalized reports; `/problem-reports/<id>` shows metadata, `deviceSummary`, the `bundle.json` tree, signed attachment downloads, and manual deletion.
- **Agent read-only API**: `GET /api/internal/problem-reports*` on `$VESCAPE_API_URL` (default `https://api.vescape.app`, or `http://localhost:3000` for a local server). Read-only by design — deleting a report stays Admin Panel only.
- **What each report contains**:
  - **Metadata**: `id`, short reference `code` (`RPT-XXXX`), `source` (`app` | `web`), `category` (`connection`, `ride_history`, `tune_refloat`, `watch`, `performance`, `app_crash`, `other`), `message`, optional `contact`, `appVersion`, `platform`, `accountId`, `deviceSummary` (OS/model/Sentry event id), timestamps, and `attachments`.
  - **Diagnostic bundle (`bundle.json`, optional)**: `stats` (SQLite row counts & DB/WAL/freelist sizes, app directory totals, free disk, RAM, Android battery optimization), **Diagnostic Events**, GPS-stripped **App Settings**, and **Boards** (cached Board/Motor configs, revisions, Tune Profiles, Board Warnings, recent VESC faults).
  - **Attachments (up to 10, up to 1 GiB each)**: rider-attached screenshots, screen recordings, Ride CSV exports (`ride_export`), and Debug Recordings (`debug_recording`).

## Credential & getting access

The API requires an **Internal API key** with the **`Problem Reports (read)`** (`reports:read`) scope. Check `$VESCAPE_REPORTS_API_KEY` first, falling back to `$VESCAPE_INTERNAL_API_KEY` (both loaded from `~/.config/fish/conf.d/vescape-secrets.fish`), and `$VESCAPE_API_URL` (default `https://api.vescape.app`).

- **Never** print, echo, log, or paste the key value. Reference the variable only.
- **Never** write the key into a repository file, commit, issue, or PR.
- If neither variable is set, or the API answers `401`: **stop** and tell the user how to enable access (do not ask them to paste a key into chat):
  1. Open **Admin Panel → Internal API keys** (`/internal-api-keys`).
  2. Issue a key with **Problem Reports (read)** checked (keys issued for CI/assets do not get `reports:read` by default).
  3. Add it to `~/.config/fish/conf.d/vescape-secrets.fish`:
     ```fish
     set -gx VESCAPE_REPORTS_API_KEY '<key>'
     set -gx VESCAPE_API_URL 'https://api.vescape.app'
     ```
  4. Start a new shell (or tell them they can also view the report directly in the Admin Panel at `/problem-reports`).

## Inspecting reports

Resolve the key and base URL inside each shell command without echoing the key:

```bash
KEY="${VESCAPE_REPORTS_API_KEY:-$VESCAPE_INTERNAL_API_KEY}"
API="${VESCAPE_API_URL:-https://api.vescape.app}"
```

### List recent reports

Optional query parameters: `limit` (1–100, default 25), `category`, `source` (`app` | `web`), `code` (`RPT-XXXX`), `includeUnfinalized=true`.

```bash
curl -fsS "$API/api/internal/problem-reports?limit=20" \
  -H "Authorization: Bearer $KEY"
```

### Get one report (by `RPT-XXXX` code or UUID)

```bash
curl -fsS "$API/api/internal/problem-reports/RPT-7KQ2" \
  -H "Authorization: Bearer $KEY"
```

### Download the diagnostic bundle (`bundle.json`)

Save bundles to `/tmp` so large payloads don't flood context, then inspect targeted keys:

```bash
mkdir -p /tmp/problem-report-RPT-7KQ2
curl -fsS "$API/api/internal/problem-reports/RPT-7KQ2/bundle" \
  -H "Authorization: Bearer $KEY" \
  -o /tmp/problem-report-RPT-7KQ2/bundle.json
```

### Download an attachment

First request a short-lived (5-minute) signed download URL using an attachment `id` from the report detail, then download it directly from storage:

```bash
GRANT=$(curl -fsS "$API/api/internal/problem-reports/RPT-7KQ2/attachments/<attachment-id>" \
  -H "Authorization: Bearer $KEY")
URL=$(printf '%s' "$GRANT" | bun -e 'console.log(JSON.parse(await Bun.stdin.text()).url)')
curl -fsSL "$URL" -o /tmp/problem-report-RPT-7KQ2/<filename>
```

Once saved in `/tmp`, inspect screenshots with your file-reading tool or analyze CSVs / Debug Recordings with local scripts.

## Privacy & safety

- Problem Reports can contain rider contact emails, GPS tracks (Ride exports, Debug Recordings), and personal screenshots.
- Keep downloaded files in `/tmp` only; never commit them or paste raw rider PII into public GitHub issues or PRs.
- A `404` on `/api/internal/problem-reports*` can mean the report/bundle/attachment does not exist, an attachment was never uploaded, or the target server does not have S3 Problem Report storage configured.
