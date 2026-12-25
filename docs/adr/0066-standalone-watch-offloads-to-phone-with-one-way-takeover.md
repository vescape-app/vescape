# Standalone watch offloads to the phone with one-way takeover

A **Standalone Watch** (Wear OS or watchOS) is an additional riding mode when the phone app is absent or dead, not an independent cloud client. The phone remains the Rider's primary host for Ride History, Sync, Ride Weather, Privacy Zones, and Board setup.

- **Phone-only cloud Sync and Privacy Zones:** The watch writes flat, crash-safe **Watch Ride Batches** locally using `VescapeCore` codecs (no Room or GRDB on the wrist) and transfers them to the paired phone. Phone ingest applies the phone's current authoritative Privacy Zones (dropping both in-zone GPS Fixes and time-matched Telemetry Samples, amending ADR 0009), merges batches idempotently through a durable batch ledger, rebuilds only the affected Ride History range, triggers Ride Weather and Rider Month Stats, and lets Sync upload to the server when enabled. The watch deletes a local batch only after the phone confirms its database commit.
- **Manual tap-to-connect with a lightweight `heldByWatch` guard:** Standalone connect is offered only when no active phone app is seen and a saved Board advertises nearby, always initiated by an explicit Rider tap. While the watch holds the single-central BLE link, it publishes an expiring `watchSession` status so the phone suppresses automatic connects, `Restore`, and already-reconnecting phone sessions during brief watch BLE blips, while explicit Rider taps still win and a dead watch expires out automatically.
- **One-way Watch -> Phone takeover:** Switching devices while both are alive runs only from watch back to phone (**Watch Takeover**). Yielding closes the watch session without a `recording_stop` marker or manual-disconnect tombstone, passes 3-state recording intent and any active VESC Fault Occurrence ID to the phone, and lets the phone wait for the Board's advertisement before connecting so both halves stitch into one continuous Ride Recording.
- **Board identity via `controllerId` in `board_settings`:** CoreBluetooth peripheral UUIDs are per-device, so Apple Watch cannot reuse the iPhone's `bleId`. The phone parses the 12-byte hardware UUID already returned in `COMM_FW_VERSION` replies and stores it as a nullable `controllerId` Board Setting (zero schema migrations, cleared on relink, backfilled on Link Integrity Check without bumping `CURRENT_LINK_VERSION`). watchOS verifies `controllerId` on first standalone connect before recording or sending commands, then caches its watch-local peripheral UUID.
- **Safety boundaries in v1:** Standalone alerts run `AlertEngine` on pre-expanded fixed rules pushed from the phone, outputting simplified warning/critical beeps, Geiger audio, and haptics (no Voice Packs, TTS, or Weather Alerts). Board Move and Remote Tilt stay disabled in standalone mode because co-locating the hold gesture and the 300 ms dead-man timer on one wrist device changes the ADR 0033 / ADR 0049 safety model.

## Considered Options

- **Direct Watch -> Server Sync:** rejected for v1. Duplicating Device Token auth, Sync Engine, Sync Cursors, and Sync Actions on both watch OSes adds high maintenance cost when rides already flow through the paired phone.
- **Sync Privacy Zones to the watch and fail closed if never synced:** rejected. The watch never shares locations externally; enforcing Privacy Zones on phone ingest keeps the watch a simple local recorder, avoids an offline "refuse to record" failure state, and honors mid-ride phone zone edits.
- **Automatic watch takeover on Mirror loss + persisted ownership lease:** rejected. Brief phone BLE drops race the phone's 120 s Ride Dropout Grace, background service/workout starts hit OS restrictions, and a persisted lease risks stranding auto-connect when a watch dies.
- **New `boards.controller_id` column:** rejected. Only `ble_id` lives on `boards`; Link Identity fields live in `board_settings`, and the server's `BoardSchema` is strict.

## Consequences

- Standalone rides appear in Ride History, Ride Weather, Rider Month Stats, and cloud Sync once transferred to the phone.
- Watch batches briefly hold raw home coordinates on the wrist until transferred and confirmed committed (the ADR 0009 watch-offload exception).
- `vescape-server` must deploy chunk-merging Sync before watch-ingested chunks upload to the server in production.
