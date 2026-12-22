# Ride Tracks are packed into minute chunks

Extends [ADR-0045](0045-telemetry-chunks-replace-sealed-frames.md) to the Ride Track. One row per GPS Fix made `ride_track_points` the largest synced table, about two thirds of all synced data. On a development database of 233,719 fixes, one-minute chunks take 13 times less space than the rows.

`ride_track_chunks` holds one raw-deflate blob per `(board_key, minute_start_ms)`, in the container Telemetry Chunks use (`MinuteChunkBlob`) with its own columns and codec version. `ride_track_points` stays as the write buffer, and the form fixes upload in during a ride.

- **The app packs, the server never decodes.** The server stores each blob as sent, and a stored chunk replaces that minute's points there (`vescape-server/docs/adr/0025-ride-tracks-are-stored-as-chunks.md`).
- **The `telemetryStorage` Maintenance Job does the packing**, after a ride and never during one. It decodes and compares each chunk before deleting the points in it. The first run after an update packs all existing history; readers merge both forms, so an unfinished run hides nothing.
- **A fix is identified by its Board and exact fix time.** A late point joins its minute's chunk, and one whose time is already there is dropped. A pulled chunk removes the local points it contains and leaves the others.
- **Packing pulled points must not upload them.** Packing discards the `pulled` flag. A minute that gains only pulled fixes is therefore written with sync triggers off: a new chunk gets no `sync_seq`, and an existing one keeps its stamps. One fix from this phone makes the minute upload. An Account switch marks every buffered point `pulled`, so the previous Account's track never reaches the next one.
- **A chunk that cannot be decoded hides only itself.** Reads and exports skip it, points in the same minute stay as points, and the job reports the minute as failed. A stored minute summary is not rebuilt without it, since the poorer copy would upload. A range delete removes it only when the range covers all of it.

## Considered Options

- **Five-minute chunks:** 19 times smaller instead of 13. Rejected because every other derived record is keyed by minute, and a trim or a late fix would rewrite five times as much.
- **Serving older apps points or a separate pull tier:** rejected. The server would have to decode chunks, or older phones would keep holes in their Ride History. Sync has a minimum app version instead.

## Consequences

- If two phones hold different halves of the same minute, the newer chunk wins, as with Telemetry Chunks.
- Fixes on the server from a phone that never updates stay there as points. Other phones still pull and show them.
