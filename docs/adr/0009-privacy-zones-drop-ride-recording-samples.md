# Privacy Zones drop Ride Recording data on write

Inside an enabled Privacy Zone, native drops whole Telemetry Samples and Ride Track fixes before persistence. Never store hidden coordinates, privacy markers, or continuity flags, and never pause recording (pausing leaks zone-boundary timing in the UI, unlike Idle Pause which has no secret to hide). Live State and live map stay unaffected, and changing zones never rewrites existing Ride History.

**Rider Signal / Ride Hazard exception:** sending a signal or hazard is an explicit opt-in to share that spot, so its one-shot location leaves the phone even inside a Privacy Zone (or while zones are loading), while Rider Presence and Ride Recording keep dropping.

**Standalone Watch offload exception (ADR 0066):** a **Standalone Watch** never uploads to the server or shares Rider Presence; it only buffers local **Watch Ride Batches** to offload to the Rider's paired phone. The watch records raw GPS Fixes and Telemetry Samples locally without syncing Privacy Zones, and phone ingest filters incoming batches against the phone's current enabled Privacy Zones (dropping both in-zone GPS Fixes and Telemetry Samples time-matched to an in-zone fix) before durable persistence or Sync sees them.
