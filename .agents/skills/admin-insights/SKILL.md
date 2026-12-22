---
name: admin-insights
description: Read what Riders have synced to the Vescape server via the read-only Internal API, totals (Sync adoption and storage, Refloat versions, changed App Settings, popular tune values, most common Diagnostic Events) and one Account's synced rows (Boards, tunes, config revisions, diagnostics), and explain how to set up access when no key is configured. Use when the user invokes `/admin-insights`, asks which settings, tunes, firmware versions or errors are common among Riders, or wants to look at a specific Rider's synced data.
requires:
  bins: ['curl']
---

# Admin Insights and synced data

Two read-only sources, on two hosts:

| Question                                     | Endpoint                                                               | Scope                                      |
| -------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------ |
| What do Riders in general use, change or hit | `GET $VESCAPE_ADMIN_URL/api/internal/insights`                         | `insights:read`                            |
| Which Accounts have synced                   | `GET $VESCAPE_API_URL/api/internal/sync/accounts`                      | `sync:read`                                |
| What did one Account sync                    | `GET $VESCAPE_API_URL/api/internal/sync/accounts/<account-id>/<table>` | `sync:read`, or `sync-location:read` below |

Start with Insights: it answers most questions without opening anybody's data. The same totals are on the Admin Panel's `/insights` page.

## Credential & getting access

Check `$VESCAPE_INSIGHTS_API_KEY` first, falling back to `$VESCAPE_INTERNAL_API_KEY` (both loaded from `~/.config/fish/conf.d/vescape-secrets.fish`).

- **Never** print, echo, log, or paste the key value, and never write it into a file in a repository, a commit, an issue, or a PR.
- If neither variable is set, or an endpoint answers `401`: **stop** and tell the user how to enable access (do not ask them to paste a key into chat):
  1. Open **Admin Panel → Internal API keys** (`/internal-api-keys`).
  2. Issue a key with **Insights totals (read)** and, for one Account's rows, **Synced data (read)**. Add **Synced GPS and Places (read)** only when the task needs locations.
  3. Add it to `~/.config/fish/conf.d/vescape-secrets.fish` as `set -gx VESCAPE_INSIGHTS_API_KEY '<key>'`, then start a new shell.
- A `401` on one table only usually means the key lacks `sync-location:read`. Ask before suggesting that scope.

```bash
KEY="${VESCAPE_INSIGHTS_API_KEY:-$VESCAPE_INTERNAL_API_KEY}"
API="${VESCAPE_API_URL:-https://api.vescape.app}"           # local: http://localhost:3000
ADMIN="${VESCAPE_ADMIN_URL:-https://admin.vescape.app}"     # local: http://localhost:3001
```

A key belongs to one database: a production key does not work locally.

## Totals

`days` is `7` (default) or `30` and applies to `diagnostics` only.

```bash
curl -fsS "$ADMIN/api/internal/insights?days=30" -H "Authorization: Bearer $KEY" -o /tmp/insights.json
```

- `accounts`: Accounts that have synced anything
- `sync`: `registered` Accounts, `devices`, Accounts with `rides` and with `places` on the server, `rideMinutes` of telemetry, and `stored` bytes and Accounts per kind of data. The Rides and Places switches stay on the phone, so these count Accounts that hold such rows, not switches turned on
- `versions`: live Boards per Refloat version; `null` when never reported
- `settings`: App Settings off their default, by number of Accounts, with the chosen values
- `tunes`: per Refloat version, each tune field's most common value, median, default, `changed` (Boards off the default) and `edits`
- `diagnostics`: `accounts` that sent any event, and `groups` by event, operation and phase with their top messages. `failure: false` marks routine events; filter on `failure: true` for errors

Diagnostic Events come only from Riders who turned on Rides sync, so never present them as a share of all Riders. With few Accounts, quote counts rather than percentages.

## One Account's synced rows

Get the Account id from the user, from a Problem Report's `accountId` (the `admin-reports` skill), or from the list. The list names no Rider.

```bash
curl -fsS "$API/api/internal/sync/accounts" -H "Authorization: Bearer $KEY"

curl -fsS "$API/api/internal/sync/accounts/<account-id>/diagnostic-events?since=1766000000000&limit=1000" \
  -H "Authorization: Bearer $KEY" -o /tmp/diagnostic-events.json
```

The answer is `{ table, rows, hasMore }`, oldest first. `since` and `until` are epoch milliseconds, both inclusive; `limit` is 1–5000, default 500. When `hasMore` is true, narrow the range or continue with `since` set to the last row's time, dropping the rows you already have.

- **`sync:read`**: `app-settings`, `boards`, `board-settings`, `board-warnings`, `alerts`, `tune-profiles`, `favorites`, `board-config-schemas`, `board-config-revisions`, `accessories`, `accessory-brake-light`, `accessory-capability-settings`, `accessory-ground-clearance`, `telemetry-chunks`, `telemetry-markers`, `diagnostic-events`, `vesc-fault-occurrences`, `vesc-fault-captures`, `vesc-fault-capture-samples`, `delete-actions`
- **`sync-location:read`**: `places`, `privacy-zones`, `ride-track-points`, `telemetry-minute-buckets`

An empty table can mean the Rider never turned that sync on. `telemetry-chunks` payloads are encoded by the app and the server cannot decode them. A `404` is an unknown Account, one being deleted, or an unknown table.

## Privacy

- Rows hold personal data: rider names, Bluetooth ids, Board nicknames, and locations. Read only the Account and tables the task needs.
- Keep downloads in `/tmp`. Never commit them or put names, ids, coordinates or raw rows into issues, PRs or commits.
- Report coordinates only when the user asks for them.
