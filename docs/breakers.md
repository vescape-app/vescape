# Breakers

A **Breaker** is an operator-controlled switch for one shipped app capability, evaluated by `vescape-server` on `GET /api/app-status` and persisted natively on the phone.

## How it works

1. The app sends `Vescape-App-Platform: android | ios` alongside `Vescape-App-Version` on every App Status refresh (launch, foreground, sign-in, and 401/426).
2. The server evaluates every Breaker in Postgres against `(platform, installed)` using each platform's switch, minimum version floor, and optional blocked SemVer range, returning `breakers: string[]` of keys currently on.
3. Native `BreakerCoordinator` (Android and iOS) subscribes to `AppStatusCoordinator` and persists only the remote Breaker set (`SharedPreferences` / `UserDefaults`). Full `AppStatus` is never persisted.
   - `breakers` present (even `[]`): replaces the persisted set.
   - `breakers` absent (DB outage or older server): keeps the persisted set so offline rides or server blips never trip live capabilities.
   - Unknown or never-fetched key: off (`false`).
4. Native reads `BreakerCoordinator.isEnabled(key)` directly; `VescapeCore` receives plain booleans (ADR 0064). JS reads `useBreaker(key)` from `src/modules/release/store/breakersStore.ts`.
5. Debug builds expose in-memory local overrides under Settings -> Dev -> Other -> Breakers (`setBreakerOverride`), which never mutate persisted remote state and are no-ops in release builds.

## Safety boundary

- Read a Breaker once when a unit of work begins and hold that value until it ends. For Board work, that is the whole **Board Session**.
- Turning a Breaker off takes effect on the next foreground refresh and must never terminate an active **Board Session** or **Ride Recording** (ADR 0025).
- Never gate schema migrations, SQLite readers, sync wire formats, Ride Recording, or rider-configured alerts. Data written while a Breaker is on must remain readable while it is off.

## When to use (and not use) a Breaker

Breakers are rare, temporary scaffolding, never the default.

- **Decide during planning:** discuss whether a feature needs a Breaker during spec/planning. Never invent a Breaker unasked during implementation.
- **Only use when both hold:** real blast radius (major new surface, risky native/hardware work, or new external dependency you want to enable after a release settles) **and** one clean seam (1 to 2 entry points; leaf components and domain helpers stay unaware of Breakers).
- **Do not use** for simple features, UI polish, bugfixes, or deep cross-cutting changes where gating would duplicate paths or hurt code quality.
- **Registry and cleanup:** register active keys in `src/modules/release/constants/breakers.ts` (`BREAKER_KEYS`). Once a capability has been on and stable for a release or two, remove the check from app code and leave the server row on for older builds (never delete or reuse a Breaker key).
