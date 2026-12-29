# Breakers

A **Breaker** is an operator-controlled switch for one shipped app capability, evaluated by `vescape-server` on `GET /api/app-status` and persisted natively on the phone.

## How it works

1. The app sends `Vescape-App-Platform: android | ios` alongside `Vescape-App-Version` on every App Status refresh (launch, foreground, sign-in, and 401/426).
2. The server evaluates every Breaker in Postgres against `(platform, installed)` using each platform's switch, minimum version floor, and optional blocked SemVer range, returning `breakers: string[]` of keys currently on.
3. Native `BreakerCoordinator` (Android and iOS) subscribes to `AppStatusCoordinator` and persists only the remote Breaker set paired with the installed app version (`SharedPreferences` / `UserDefaults`). Full `AppStatus` is never persisted.
   - `breakers` present (even `[]`): replaces the persisted set for the installed version.
   - `breakers` absent (DB outage, malformed array, or older server): keeps the persisted set so offline rides or server blips never trip live capabilities.
   - App version changed (update or backup restore from another version): starts empty (`off`) until the first App Status refresh for the new version succeeds, so a newly installed blocked build never inherits enabled Breakers from an earlier version.
   - Unknown or never-fetched key: off (`false`).
4. Native reads `BreakerCoordinator.isEnabled(key)` directly; `VescapeCore` receives plain booleans (ADR 0064). JS reads `useBreaker(key)` from `src/modules/release/store/breakersStore.ts` (initialized synchronously from native).
5. Debug builds expose in-memory local overrides under Settings -> Dev -> Other -> Breakers (`setBreakerOverride`), which never mutate persisted remote state and are no-ops in release builds.

## Safety boundary

- Native long-lived work reads a Breaker once when a unit of work begins and holds that value until it ends. For Board work, that is the whole **Board Session**.
- `useBreaker(key)` in JS is live and display-only (it reflects the latest snapshot as soon as App Status refreshes). Do not rely on `useBreaker` to guard mid-ride native state; gate native work in native code.
- Turning a Breaker off takes effect on the next foreground refresh and must never terminate an active **Board Session** or **Ride Recording** (ADR 0025).
- Never gate schema migrations, SQLite readers, sync wire formats, Ride Recording, or rider-configured alerts. Data written while a Breaker is on must remain readable while it is off.

## When to use (and not use) a Breaker

Breakers are rare, temporary scaffolding, never the default.

- **Decide during planning:** discuss whether a feature needs a Breaker during spec/planning. Never invent a Breaker unasked during implementation.
- **Only use when both hold:** real blast radius (major new surface, risky native/hardware work, or new external dependency you want to enable after a release settles) **and** one clean seam (1 to 2 entry points; leaf components and domain helpers stay unaware of Breakers).
- **Do not use** for simple features, UI polish, bugfixes, or deep cross-cutting changes where gating would duplicate paths or hurt code quality.
- **Registry and cleanup:** register active keys in `src/modules/release/constants/breakers.ts` (`BREAKER_KEYS`). Once a capability has been on and stable for a release or two, remove the check from app code and leave the server row on for older builds (never delete or reuse a Breaker key).
