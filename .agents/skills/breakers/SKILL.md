---
name: breakers
description: Inspect, create, update, enable, and trip Vescape Breakers via the scoped Internal API (`/api/internal/breakers`), and explain how to set up access when no breakers-scoped key is configured. Use when the user invokes `/breakers`, asks to check or toggle Breakers, wants to block a buggy app version or platform in an incident, or asks about Breaker status during Sentry or Problem Report triage.
requires:
  bins: ['curl']
---

# Breakers

Inspect and operate **Breakers** (operator-controlled switches for shipped app capabilities) via `$VESCAPE_API_URL/api/internal/breakers` (default `https://api.vescape.app`, or `http://localhost:3000` for a local server).

## What lives there

- **Human UI (Admin Panel):** `/breakers` (**Breaker Panel**) shows every Breaker, per-platform status (`Not yet on`, `On`, `Tripped`), minimum version floors (`from`), optional blocked SemVer ranges (`blocked`), audit trail (`changedAt`, `changedBy`, `note`), and one-click Trip / Trip all controls.
- **Agent API:** `/api/internal/breakers*` (exempt from the `Vescape-App-Version` Online Capability gate).
- **Rules that always hold:**
  - Every Breaker has independent Android and iOS controls (`on`, strict `MAJOR.MINOR.PATCH` `from` floor, optional `blocked` SemVer range).
  - Breakers are never deleted and keys are never reused (deleting a row would turn the capability off on older app builds still checking it).
  - Trips update `/api/app-status` immediately, take effect on phones on their next foreground refresh, and never end a running Board Session.

## Credential & getting access

The API requires an **Internal API key** with:

- **`Breakers (read)`** (`breakers:read`) for `GET` requests (`breakers:write` also satisfies reads).
- **`Breakers (write)`** (`breakers:write`) for `POST` and `PATCH` mutations.

Check `$VESCAPE_BREAKERS_API_KEY` first, falling back to `$VESCAPE_INTERNAL_API_KEY` (both loaded from `~/.config/fish/conf.d/vescape-secrets.fish`), and `$VESCAPE_API_URL` (default `https://api.vescape.app`).

- **Never** print, echo, log, or paste the key value. Reference the variable only.
- **Never** write the key into a repository file, commit, issue, or PR.
- If neither variable is set, or the API answers `401`: **stop** and tell the user how to enable access (do not ask them to paste a key into chat):
  1. Open **Admin Panel -> Internal API keys** (`/internal-api-keys`).
  2. Issue a key with **Breakers (read)** (and **Breakers (write)** if you want agents to mutate or trip Breakers).
  3. Add it to `~/.config/fish/conf.d/vescape-secrets.fish`:
     ```fish
     set -gx VESCAPE_BREAKERS_API_KEY '<key>'
     set -gx VESCAPE_API_URL 'https://api.vescape.app'
     ```
  4. Start a new shell (or use the Admin Panel at `/breakers` directly).

## Operating Breakers

Resolve the key and base URL inside each shell command without echoing the key:

```bash
KEY="${VESCAPE_BREAKERS_API_KEY:-$VESCAPE_INTERNAL_API_KEY}"
API="${VESCAPE_API_URL:-https://api.vescape.app}"
```

### List all Breakers or inspect one

Safe to run freely during `/sentry`, `/admin-reports`, or `/admin-insights` triage:

```bash
curl -fsS "$API/api/internal/breakers" \
  -H "Authorization: Bearer $KEY"

curl -fsS "$API/api/internal/breakers/<key>" \
  -H "Authorization: Bearer $KEY"
```

### Trip a Breaker in an incident

`POST /api/internal/breakers/<key>/trip` rejects unknown fields and explicit `null` values, and always requires a `reason` (include the Sentry issue id or `RPT-XXXX` code) plus an explicit target. Pick the narrowest blast radius first:

1. **Block a single buggy version (or SemVer range) on one platform** (unions onto any existing blocked range without overwriting it):
   ```bash
   curl -fsS -X POST "$API/api/internal/breakers/<key>/trip" \
     -H "Authorization: Bearer $KEY" \
     -H "Content-Type: application/json" \
     -d '{"platform":"android","blocked":"0.113.0","reason":"Crash spike on Android 0.113.0 (RPT-XXXX)"}'
   ```
2. **Block a buggy version on both platforms:**
   ```bash
   curl -fsS -X POST "$API/api/internal/breakers/<key>/trip" \
     -H "Authorization: Bearer $KEY" \
     -H "Content-Type: application/json" \
     -d '{"blocked":"0.113.0","reason":"Shared regression on 0.113.0"}'
   ```
3. **Trip one platform completely** (preserves its `from` floor and `blocked` range):
   ```bash
   curl -fsS -X POST "$API/api/internal/breakers/<key>/trip" \
     -H "Authorization: Bearer $KEY" \
     -H "Content-Type: application/json" \
     -d '{"platform":"android","reason":"Android outage"}'
   ```
4. **Trip both platforms at once** (`all: true` is required so a mistyped payload can never trigger a global trip):
   ```bash
   curl -fsS -X POST "$API/api/internal/breakers/<key>/trip" \
     -H "Authorization: Bearer $KEY" \
     -H "Content-Type: application/json" \
     -d '{"all":true,"reason":"Backend incident"}'
   ```

### Create or update a Breaker

`POST /api/internal/breakers` creates a Breaker (starts off unless `on: true` and `from` are both provided). `PATCH /api/internal/breakers/<key>` updates `description`, `note`, or per-platform `on`, `from`, and `blocked` (`null` clears `from` when off or clears `blocked`). Unknown fields and empty platform objects return `400`.

```bash
curl -fsS -X POST "$API/api/internal/breakers" \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{"key":"crew-map","description":"Live crew map overlay","android":{"from":"0.112.0"}}'

curl -fsS -X PATCH "$API/api/internal/breakers/crew-map" \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{"android":{"on":true},"note":"Android 0.112.0 stable"}'
```

## Safety & discipline

- **Confirm before mutating production:** read freely, but confirm with the user before creating, turning on, editing, or tripping a production Breaker unless the user explicitly instructed that exact action.
- **No code bloat:** when planning or coding features, Breakers are rare, temporary scaffolding. Decide during planning whether a large, risky capability with one clean seam warrants one; never add a Breaker unasked during implementation, and skip them for simple features or cross-cutting changes where gating hurts code quality.
