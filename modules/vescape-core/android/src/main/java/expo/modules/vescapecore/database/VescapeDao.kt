package expo.modules.vescapecore.database

import androidx.room.Dao
import androidx.room.Delete
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Transaction
import androidx.room.Update
import androidx.room.Upsert
import org.json.JSONObject
import app.vescape.core.config.BoardConfigChangeNotice
import expo.modules.vescapecore.telemetry.AlertPresetPersistence
import expo.modules.vescapecore.telemetry.BucketRoutePreview
import expo.modules.vescapecore.telemetry.METRIC_EXCLUSION_RANGE_MERGE_GAP_MS
import expo.modules.vescapecore.telemetry.MetricSanitizerConfig
import expo.modules.vescapecore.telemetry.MinuteDrain
import expo.modules.vescapecore.telemetry.MinuteDrainBatch
import expo.modules.vescapecore.telemetry.RideTrackChunks
import expo.modules.vescapecore.telemetry.RideSummariesChunkResult
import expo.modules.vescapecore.telemetry.RideSummariesContext
import expo.modules.vescapecore.telemetry.TELEMETRY_BUCKET_SIZE_MS
import expo.modules.vescapecore.telemetry.TelemetryChunks
import expo.modules.vescapecore.telemetry.TelemetryMinuteKey
import expo.modules.vescapecore.telemetry.TelemetryTimeRange
import expo.modules.vescapecore.telemetry.DecodedExternalBatch
import expo.modules.vescapecore.telemetry.ExternalChunkIngestResult
import expo.modules.vescapecore.telemetry.RIDE_SUMMARIES_DIRTY_RANGE_KEY
import expo.modules.vescapecore.telemetry.ROTATE_EXTERNAL_INGEST_EPOCH_SQL
import expo.modules.vescapecore.telemetry.RideSummariesDirtyRange
import expo.modules.vescapecore.telemetry.RideSummariesWindow
import expo.modules.vescapecore.telemetry.WeatherBackfillMark
import expo.modules.vescapecore.telemetry.drainMinutesImpl
import expo.modules.vescapecore.telemetry.ensureExternalIngestEpochImpl
import expo.modules.vescapecore.telemetry.mergeExternalBatchImpl
import expo.modules.vescapecore.telemetry.storedExternalIngestEpoch
import expo.modules.vescapecore.telemetry.publishWeatherBackfillImpl
import expo.modules.vescapecore.telemetry.rebuildRideSummariesRangeStepImpl
import expo.modules.vescapecore.telemetry.rideSummariesRangeWindowsImpl
import expo.modules.vescapecore.telemetry.dropPackedRideTrackPointsImpl
import expo.modules.vescapecore.telemetry.firstTelemetrySampleAtOrAfter
import expo.modules.vescapecore.telemetry.packRideTrackMinuteImpl
import expo.modules.vescapecore.telemetry.readTelemetryFramesImpl
import expo.modules.vescapecore.telemetry.rideTrackPageImpl
import expo.modules.vescapecore.telemetry.saveNewerLastBatteryImpl
import expo.modules.vescapecore.telemetry.saveNewerLastOdometerImpl
import expo.modules.vescapecore.telemetry.sealTelemetryMinuteImpl
import expo.modules.vescapecore.telemetry.telemetryAnchorMs
import expo.modules.vescapecore.telemetry.telemetrySampleExists
import expo.modules.vescapecore.telemetry.UNKNOWN_TELEMETRY_BOARD_ID
import expo.modules.vescapecore.telemetry.UNKNOWN_TELEMETRY_BOARD_NAME
import expo.modules.vescapecore.telemetry.WeatherBackfillCursor
import expo.modules.vescapecore.telemetry.WeatherBackfillPage
import expo.modules.vescapecore.telemetry.WeatherBackfillSegment
import expo.modules.vescapecore.telemetry.WeatherObservation
import expo.modules.vescapecore.telemetry.rebuildRideSummariesChunkImpl
import expo.modules.vescapecore.telemetry.shouldStoreWeatherObservation
import expo.modules.vescapecore.telemetry.storeWeatherBackfillImpl
import expo.modules.vescapecore.telemetry.subtractProtectedTelemetryRanges
import expo.modules.vescapecore.telemetry.tuneCompatibilityVersion
import expo.modules.vescapecore.telemetry.weatherBackfillPageImpl
import expo.modules.vescapecore.telemetry.weatherProtectionStart

/**
 * @parity /modules/vescape-core/ios/telemetry/RideTrackStore.swift `RIDE_TRACK_SELECT`
 */
private const val RIDE_TRACK_SELECT = """
  SELECT t.id, b.id AS board_id, t.fix_at_ms, t.latitude_e7, t.longitude_e7, t.accuracy_cm,
    t.gps_speed_centi_mps, t.bearing_centi_deg, t.altitude_cm
  FROM ride_track_points t LEFT JOIN boards b ON b.key = t.board_key
"""

/**
 * @parity /modules/vescape-core/ios/telemetry/RideTrackStore.swift `BOARD_KEY_OF_BOARD_ID`
 */
private const val BOARD_KEY_OF_BOARD_ID =
  "(CASE WHEN :boardId IS NULL THEN NULL ELSE IFNULL((SELECT key FROM boards WHERE id = :boardId), -1) END)"

/**
 * @parity /modules/vescape-core/ios/telemetry/MinuteChunkStore.swift `headers`
 */
private const val CHUNK_HEADER_COLUMNS =
  "SELECT c.id, b.id AS board_id, c.minute_start_ms, c.sample_count, c.first_at_ms, c.last_at_ms"

private const val CHUNK_HEADER_RANGE = """
  LEFT JOIN boards b ON b.key = c.board_key
  WHERE c.minute_start_ms > :fromMs - 60000 AND c.minute_start_ms <= :toMs
    AND c.last_at_ms >= :fromMs AND c.first_at_ms <= :toMs
    AND (:allBoards OR c.board_key IS $BOARD_KEY_OF_BOARD_ID)
  ORDER BY c.minute_start_ms, c.board_key
"""

// @parity /modules/vescape-core/ios/telemetry/TelemetryRows.swift
@Dao
interface VescapeDao {
  @Insert
  suspend fun insertExclusionRange(exclusion: MetricExclusionRangeEntity): Long

  @Query(
    """
    SELECT * FROM metric_exclusion_ranges
    WHERE start_ms <= :toMs
      AND end_ms >= :fromMs
      AND (:boardId IS NULL OR board_id = :boardId)
    ORDER BY start_ms ASC
    """,
  )
  suspend fun getExclusions(fromMs: Long, toMs: Long, boardId: String?): List<MetricExclusionRangeEntity>

  @Query("DELETE FROM metric_exclusion_ranges WHERE start_ms <= :toMs AND end_ms >= :fromMs")
  suspend fun deleteExclusionsRange(fromMs: Long, toMs: Long): Int

  @Query("DELETE FROM metric_exclusion_ranges WHERE start_ms <= :toMs AND end_ms >= :fromMs AND ((:boardId IS NOT NULL AND board_id = :boardId) OR (:boardId IS NULL AND board_id IS NULL))")
  suspend fun deleteExclusionsRangeForBoard(fromMs: Long, toMs: Long, boardId: String?): Int

  @Query("DELETE FROM metric_exclusion_ranges")
  suspend fun clearExclusions()

  @Query(
    """
    SELECT * FROM metric_exclusion_ranges
    WHERE board_id = :boardId
      AND reason = :reason
      AND end_ms >= :startMs - :mergeGapMs
    ORDER BY end_ms DESC
    LIMIT 1
    """,
  )
  suspend fun getMergeableExclusionRange(
    boardId: String,
    reason: String,
    startMs: Long,
    mergeGapMs: Long,
  ): MetricExclusionRangeEntity?

  @Update
  suspend fun updateExclusionRange(exclusion: MetricExclusionRangeEntity)

  @Query("SELECT * FROM places ORDER BY created_at ASC")
  suspend fun getPlaces(): List<PlaceEntity>

  @Query("SELECT * FROM places WHERE privacy_zone_enabled = 1")
  suspend fun getEnabledPrivacyPlaces(): List<PlaceEntity>

  @Insert(onConflict = OnConflictStrategy.ABORT)
  suspend fun insertPlaceRow(place: PlaceEntity)

  @Update
  suspend fun updatePlaceRow(place: PlaceEntity): Int

  @Transaction
  suspend fun upsertPlace(place: PlaceEntity) {
    if (updatePlaceRow(place) == 0) insertPlaceRow(place)
  }

  @Query("DELETE FROM places WHERE id = :id")
  suspend fun deletePlaceRow(id: String): Int

  @Transaction
  suspend fun deletePlace(id: String) {
    if (deletePlaceRow(id) > 0) recordSyncAction(SyncAction.Place(id))
  }

  @Insert
  suspend fun insertFrames(frames: List<TelemetryFrameEntity>): List<Long>

  @Update
  suspend fun updateFrame(frame: TelemetryFrameEntity)

  /** @parity /modules/vescape-core/ios/telemetry/ExternalChunkPersistence.swift `mergeExternalBatch` */
  @Query("""
    SELECT EXISTS(SELECT 1 FROM telemetry_markers WHERE occurred_at_ms = :occurredAtMs AND type = :type
      AND board_id IS :boardId AND message IS :message AND gap_ms IS :gapMs)
  """)
  suspend fun markerExists(occurredAtMs: Long, type: String, boardId: String?, message: String?, gapMs: Long?): Boolean

  @Insert
  suspend fun insertMarkers(markers: List<TelemetryMarkerEntity>)

  @Insert
  suspend fun insertDiagnosticEvent(event: DiagnosticEventEntity): Long

  @Insert(onConflict = OnConflictStrategy.IGNORE)
  suspend fun insertBucket(bucket: TelemetryMinuteBucketEntity): Long

  @Update
  suspend fun updateBucket(bucket: TelemetryMinuteBucketEntity)

  @Query(
    """
    SELECT * FROM telemetry_minute_buckets
    WHERE bucket_start_ms = :bucketStartMs
      AND board_id = :boardId
    LIMIT 1
    """,
  )
  suspend fun getBucket(
    bucketStartMs: Long,
    boardId: String,
  ): TelemetryMinuteBucketEntity?

  @Transaction
  suspend fun upsertBuckets(buckets: Collection<TelemetryMinuteBucketEntity>) {
    for (bucket in buckets) {
      val existing = getBucket(bucket.bucketStartMs, bucket.boardId)
      if (existing == null) {
        insertBucket(bucket)
      } else {
        updateBucket(existing.merge(bucket))
      }
    }
  }

  @Transaction
  suspend fun insertBatch(
    frames: List<TelemetryFrameEntity>,
    buckets: Collection<TelemetryMinuteBucketEntity>,
    markers: List<TelemetryMarkerEntity>,
    exclusions: List<MetricExclusionRangeEntity> = emptyList(),
    trackPoints: List<RideTrackPoint> = emptyList(),
  ) {
    if (frames.isNotEmpty()) insertFrames(frames)
    if (buckets.isNotEmpty()) upsertBuckets(buckets)
    if (markers.isNotEmpty()) insertMarkers(markers)
    if (exclusions.isNotEmpty()) upsertExclusionRanges(exclusions)
    if (trackPoints.isNotEmpty()) {
      insertRideTrackPoints(trackPoints)
      for (point in trackPoints.distinctBy { it.fixAtMs / TELEMETRY_BUCKET_SIZE_MS to it.boardId }) {
        refreshBucketRoutePreview(point.fixAtMs - point.fixAtMs % TELEMETRY_BUCKET_SIZE_MS,
          point.boardId ?: UNKNOWN_TELEMETRY_BOARD_ID)
      }
    }
  }

  /**
   * @parity /modules/vescape-core/ios/telemetry/BucketRoutePreview.swift `refreshBucketRoutePreview`
   */
  suspend fun refreshBucketRoutePreview(bucketStartMs: Long, boardId: String) {
    var unreadable = false
    val track = rideTrackPageImpl(bucketStartMs, bucketStartMs + TELEMETRY_BUCKET_SIZE_MS - 1,
      boardId.takeUnless { it == UNKNOWN_TELEMETRY_BOARD_ID }, false, Long.MIN_VALUE, Long.MIN_VALUE, Int.MAX_VALUE) { unreadable = true }
    if (unreadable) return
    updateBucketRoutePreview(bucketStartMs, boardId, BucketRoutePreview.build(track))
  }

  @Transaction
  suspend fun getBucketRouteTrack(fromMs: Long, toMs: Long, boardId: String?): List<RideTrackPoint> =
    rideTrackPageImpl(fromMs, toMs - 1, boardId, false, Long.MIN_VALUE, Long.MIN_VALUE, Int.MAX_VALUE)

  @Query("""UPDATE telemetry_minute_buckets SET route_preview = :preview
    WHERE bucket_start_ms = :bucketStartMs AND board_id = :boardId AND route_preview IS NOT :preview""")
  suspend fun updateBucketRoutePreview(bucketStartMs: Long, boardId: String, preview: String)

  @Insert
  suspend fun insertRideTrackPointRows(points: List<RideTrackPointEntity>)

  /**
   * @parity /modules/vescape-core/ios/telemetry/RideTrackStore.swift `insertRideTrackPoint`
   */
  @Transaction
  suspend fun insertRideTrackPoints(points: List<RideTrackPoint>) {
    val keys = points.mapNotNullTo(HashSet()) { it.boardId }.associateWith { resolveBoardKey(it) }
    insertRideTrackPointRows(points.map { it.toEntity(it.boardId?.let(keys::getValue)) })
  }

  @Query("SELECT key FROM boards WHERE id = :id")
  suspend fun getBoardKey(id: String): Long?

  /**
   * @parity /modules/vescape-core/ios/telemetry/RideTrackStore.swift `resolveBoardKey`
   */
  suspend fun resolveBoardKey(id: String): Long {
    mintTombstonedBoard(id, UNKNOWN_TELEMETRY_BOARD_NAME, System.currentTimeMillis())
    return checkNotNull(getBoardKey(id))
  }

  @Query("""INSERT OR IGNORE INTO boards (id, name, ble_id, created_at, deleted_at)
    VALUES (:id, :name, NULL, :nowMs, :nowMs)""")
  suspend fun mintTombstonedBoard(id: String, name: String, nowMs: Long)

  // @parity /modules/vescape-core/ios/telemetry/RideTrackStore.swift `fetchRideTrack`
  @Transaction
  suspend fun getRideTrackPoints(
    fromMs: Long,
    toMs: Long,
    boardId: String?,
    limit: Int,
  ): List<RideTrackPoint> =
    rideTrackPageImpl(fromMs, toMs, boardId, boardId == null, Long.MIN_VALUE, Long.MIN_VALUE, limit)

  // @parity /modules/vescape-core/ios/telemetry/RideExport.swift `rideExportTrackPage`
  suspend fun getRideExportTrackPage(fromMs: Long, toMs: Long, boardId: String?,
    afterMs: Long, afterId: Long, limit: Int): List<RideTrackPoint> =
    rideTrackPageImpl(fromMs, toMs, boardId, false, afterMs, afterId, limit)

  // @parity /modules/vescape-core/ios/telemetry/RideTrackStore.swift `fetchRideTrackForAggregation`
  suspend fun getRideTrackForAggregation(
    fromMs: Long,
    toMs: Long,
    boardId: String?,
  ): List<RideTrackPoint> = getRideTrackPoints(fromMs, toMs, boardId, Int.MAX_VALUE)

  // @parity /modules/vescape-core/ios/telemetry/RideTrackChunkStore.swift `rideTrackPage`
  @Query("""
    $RIDE_TRACK_SELECT
    WHERE t.fix_at_ms >= :fromMs AND t.fix_at_ms <= :toMs
      AND (:allBoards OR t.board_key IS $BOARD_KEY_OF_BOARD_ID)
      AND (t.fix_at_ms > :afterMs OR (t.fix_at_ms = :afterMs AND t.id > :afterId))
    ORDER BY t.fix_at_ms, t.id LIMIT :limit
  """)
  suspend fun getBufferedRideTrackPage(fromMs: Long, toMs: Long, boardId: String?, allBoards: Boolean,
    afterMs: Long, afterId: Long, limit: Int): List<RideTrackPoint>

  @Query("""
    SELECT * FROM ride_track_points
    WHERE board_key IS :boardKey AND fix_at_ms >= :fromMs AND fix_at_ms < :beforeMs ORDER BY fix_at_ms, id
  """)
  suspend fun getBufferedRideTrackMinute(boardKey: Long?, fromMs: Long, beforeMs: Long): List<RideTrackPointEntity>

  @Query("DELETE FROM ride_track_points WHERE id IN (:ids)")
  suspend fun deleteRideTrackPointIds(ids: List<Long>)

  suspend fun deleteBufferedRideTrackPoints(ids: List<Long>) = ids.chunked(500).forEach { deleteRideTrackPointIds(it) }

  @Query(CHUNK_HEADER_COLUMNS + " FROM ride_track_chunks c " + CHUNK_HEADER_RANGE)
  suspend fun getRideTrackChunkHeaders(fromMs: Long, toMs: Long, boardId: String?, allBoards: Boolean): List<MinuteChunkHeader>

  @Query("SELECT payload FROM ride_track_chunks WHERE id = :id")
  suspend fun getRideTrackChunkPayload(id: Long): ByteArray?

  @Query("SELECT id FROM ride_track_chunks WHERE board_key IS :boardKey AND minute_start_ms = :minuteStartMs")
  suspend fun getRideTrackChunkId(boardKey: Long?, minuteStartMs: Long): Long?

  @Query("""
    SELECT MIN(first_at_ms) FROM ride_track_chunks WHERE minute_start_ms =
      (SELECT MIN(minute_start_ms) FROM ride_track_chunks WHERE minute_start_ms > :minuteStartMs)
  """)
  suspend fun firstRideTrackChunkStartAfterMinute(minuteStartMs: Long): Long?

  @Insert
  suspend fun insertRideTrackChunk(chunk: RideTrackChunkEntity): Long

  @Query("""UPDATE ride_track_chunks SET codec_version = :codecVersion, sample_count = :sampleCount,
    first_at_ms = :firstAtMs, last_at_ms = :lastAtMs, payload = :payload WHERE id = :id""")
  suspend fun updateRideTrackChunk(id: Long, codecVersion: Int, sampleCount: Int, firstAtMs: Long, lastAtMs: Long, payload: ByteArray)

  @Query("DELETE FROM ride_track_chunks WHERE id = :id")
  suspend fun deleteRideTrackChunk(id: Long)

  @Query("DELETE FROM ride_track_chunks")
  suspend fun clearRideTrackChunks()

  @Query("INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('${SyncSchema.PULL_ACTIVE}', :active)")
  suspend fun setPullActive(active: Long)

  /**
   * @parity /modules/vescape-core/ios/telemetry/RideTrackChunkStore.swift `closedRideTrackMinutes`
   */
  @Query("""
    SELECT DISTINCT b.id AS boardId, (t.fix_at_ms / 60000) * 60000 AS minuteStartMs
    FROM ride_track_points t LEFT JOIN boards b ON b.key = t.board_key
    WHERE t.fix_at_ms < :beforeMs ORDER BY minuteStartMs
  """)
  suspend fun closedRideTrackMinutes(beforeMs: Long): List<TelemetryMinuteKey>

  @Query("SELECT EXISTS(SELECT 1 FROM ride_track_points WHERE fix_at_ms < :beforeMs LIMIT 1)")
  suspend fun hasClosedRideTrackMinute(beforeMs: Long): Boolean

  @Transaction
  suspend fun packRideTrackMinute(boardId: String?, minuteStartMs: Long): Int =
    packRideTrackMinuteImpl(boardId, minuteStartMs)

  @Transaction
  suspend fun dropPackedRideTrackPoints(boardKey: Long, minuteStartMs: Long) =
    dropPackedRideTrackPointsImpl(boardKey, minuteStartMs)

  @Query("SELECT (SELECT COUNT(*) FROM ride_track_points) + (SELECT IFNULL(SUM(sample_count), 0) FROM ride_track_chunks)")
  suspend fun countRideTrackPoints(): Long

  @Query("SELECT MIN(at) FROM (SELECT MIN(fix_at_ms) AS at FROM ride_track_points UNION ALL SELECT MIN(first_at_ms) FROM ride_track_chunks)")
  suspend fun firstRideTrackAt(): Long?

  @Query("SELECT MAX(at) FROM (SELECT MAX(fix_at_ms) AS at FROM ride_track_points UNION ALL SELECT MAX(last_at_ms) FROM ride_track_chunks)")
  suspend fun lastRideTrackAt(): Long?

  @Query(
    """
    DELETE FROM ride_track_points
    WHERE fix_at_ms >= :fromMs
      AND fix_at_ms <= :toMs
      AND board_key IS $BOARD_KEY_OF_BOARD_ID
    """,
  )
  suspend fun deleteRideTrackPointsRange(fromMs: Long, toMs: Long, boardId: String?): Int

  @Query("DELETE FROM ride_track_points WHERE fix_at_ms >= :fromMs AND fix_at_ms <= :toMs")
  suspend fun deleteRideTrackPointsRangeAllDevices(fromMs: Long, toMs: Long): Int

  @Query("DELETE FROM ride_track_points")
  suspend fun clearRideTrackPoints()

  @Transaction
  suspend fun upsertExclusionRanges(exclusions: List<MetricExclusionRangeEntity>) {
    for (exclusion in exclusions.sortedWith(compareBy({ it.boardId }, { it.reason }, { it.startMs }))) {
      val existing = getMergeableExclusionRange(
        exclusion.boardId,
        exclusion.reason,
        exclusion.startMs,
        METRIC_EXCLUSION_RANGE_MERGE_GAP_MS,
      )
      if (existing == null) {
        insertExclusionRange(exclusion)
      } else {
        updateExclusionRange(
          existing.copy(
            endMs = maxOf(existing.endMs, exclusion.endMs),
            sampleCount = existing.sampleCount + exclusion.sampleCount,
          ),
        )
      }
    }
  }

  @Query(
    """
    SELECT * FROM telemetry_minute_buckets
    WHERE (:boardId IS NULL OR board_id = :boardId)
      AND bucket_start_ms <= :beforeMs
      AND bucket_start_ms >= :fromMs
      AND bucket_start_ms <= :toMs
      AND sample_count > 0
    ORDER BY bucket_start_ms DESC
    LIMIT :limit
    """,
  )
  suspend fun getHistoryBuckets(
    fromMs: Long,
    toMs: Long,
    beforeMs: Long,
    boardId: String?,
    limit: Int,
  ): List<TelemetryMinuteBucketEntity>

  @Query("""
    SELECT * FROM telemetry_minute_buckets
    WHERE board_id = :boardId AND bucket_start_ms >= :fromMs AND bucket_start_ms <= :toMs
    ORDER BY first_sample_at_ms, bucket_start_ms
  """)
  suspend fun getFavoriteRouteBuckets(fromMs: Long, toMs: Long, boardId: String): List<TelemetryMinuteBucketEntity>

  @Query("SELECT * FROM telemetry_minute_buckets ORDER BY bucket_start_ms ASC")
  suspend fun getAllHistoryBucketsAsc(): List<TelemetryMinuteBucketEntity>

  // @parity /modules/vescape-core/ios/telemetry/RideHistoryRepository.swift `fetchRideHistoryBucketBatch`
  @Query(
    """
    SELECT * FROM telemetry_minute_buckets
    WHERE bucket_start_ms < :beforeMs AND bucket_start_ms >= (
      SELECT MIN(bucket_start_ms) FROM (
        SELECT bucket_start_ms FROM telemetry_minute_buckets
        WHERE bucket_start_ms < :beforeMs ORDER BY bucket_start_ms DESC LIMIT :limit
      )
    )
    ORDER BY bucket_start_ms DESC
    """,
  )
  suspend fun getRideBuckets(beforeMs: Long, limit: Int): List<TelemetryMinuteBucketEntity>

  // @parity /modules/vescape-core/ios/telemetry/RideHistoryRepository.swift `fetchRideHistoryBucketBatch`
  @Query("SELECT EXISTS(SELECT 1 FROM telemetry_minute_buckets WHERE bucket_start_ms < :beforeMs)")
  suspend fun hasRideBucketsBefore(beforeMs: Long): Boolean

  @Query(
    """
    SELECT * FROM telemetry_markers
    WHERE occurred_at_ms >= :fromMs
      AND occurred_at_ms <= :toMs
      AND (:boardId IS NULL OR board_id = :boardId)
    ORDER BY occurred_at_ms ASC
    """,
  )
  suspend fun getMarkers(fromMs: Long, toMs: Long, boardId: String?): List<TelemetryMarkerEntity>

  @Query(
    """
    SELECT * FROM diagnostic_events
    WHERE occurred_at_ms >= :fromMs
      AND occurred_at_ms <= :toMs
      AND (:boardId IS NULL OR board_id = :boardId)
    ORDER BY occurred_at_ms DESC
    LIMIT :limit
    """,
  )
  suspend fun getDiagnosticEvents(
    fromMs: Long,
    toMs: Long,
    boardId: String?,
    limit: Int,
  ): List<DiagnosticEventEntity>

  // @parity /modules/vescape-core/ios/telemetry/TelemetryChunkStore.swift `telemetryStream`
  @Query("""
    SELECT * FROM telemetry_frames WHERE captured_at_ms >= :fromMs AND captured_at_ms <= :toMs
      AND (:allBoards OR board_id IS :boardId)
      AND (captured_at_ms > :afterMs OR (captured_at_ms = :afterMs AND id > :afterId))
    ORDER BY captured_at_ms, id LIMIT :limit
  """)
  suspend fun getBufferFramesPage(fromMs: Long, toMs: Long, boardId: String?, allBoards: Boolean,
    afterMs: Long, afterId: Long, limit: Int): List<TelemetryFrameEntity>

  @Query("""
    SELECT MAX(captured_at_ms) FROM telemetry_frames WHERE captured_at_ms < :beforeMs
      AND (:allBoards OR board_id IS :boardId) AND (flags & 1) != 0
  """)
  suspend fun latestBufferKeyframeBefore(beforeMs: Long, boardId: String?, allBoards: Boolean): Long?

  /** @parity /modules/vescape-core/ios/telemetry/ExternalChunkPersistence.swift `materializeTelemetry` */
  @Query("""
    SELECT MIN(captured_at_ms) FROM telemetry_frames WHERE captured_at_ms >= :fromMs AND board_id IS :boardId AND (flags & 1) != 0
  """)
  suspend fun firstBufferKeyframeAtOrAfter(fromMs: Long, boardId: String?): Long?

  @Query("""
    SELECT first_at_ms FROM telemetry_chunks WHERE minute_start_ms < :beforeMs AND first_at_ms < :beforeMs
      AND (:allBoards OR board_key IS $BOARD_KEY_OF_BOARD_ID)
    ORDER BY minute_start_ms DESC LIMIT 1
  """)
  suspend fun latestChunkStartBefore(beforeMs: Long, boardId: String?, allBoards: Boolean): Long?

  @Query(CHUNK_HEADER_COLUMNS + " FROM telemetry_chunks c " + CHUNK_HEADER_RANGE)
  suspend fun getTelemetryChunkHeaders(fromMs: Long, toMs: Long, boardId: String?, allBoards: Boolean): List<MinuteChunkHeader>

  @Query("SELECT payload FROM telemetry_chunks WHERE id = :id")
  suspend fun getTelemetryChunkPayload(id: Long): ByteArray?

  @Query("SELECT id FROM telemetry_chunks WHERE board_key IS :boardKey AND minute_start_ms = :minuteStartMs")
  suspend fun getTelemetryChunkId(boardKey: Long?, minuteStartMs: Long): Long?

  @Query("""
    SELECT MIN(first_at_ms) FROM telemetry_chunks WHERE minute_start_ms =
      (SELECT MIN(minute_start_ms) FROM telemetry_chunks WHERE minute_start_ms > :minuteStartMs)
  """)
  suspend fun firstChunkStartAfterMinute(minuteStartMs: Long): Long?

  @Insert
  suspend fun insertTelemetryChunk(chunk: TelemetryChunkEntity): Long

  @Query("""UPDATE telemetry_chunks SET codec_version = :codecVersion, sample_count = :sampleCount,
    first_at_ms = :firstAtMs, last_at_ms = :lastAtMs, payload = :payload WHERE id = :id""")
  suspend fun updateTelemetryChunk(id: Long, codecVersion: Int, sampleCount: Int, firstAtMs: Long, lastAtMs: Long, payload: ByteArray)

  @Query("DELETE FROM telemetry_chunks WHERE id = :id")
  suspend fun deleteTelemetryChunk(id: Long)

  @Query("DELETE FROM telemetry_chunks")
  suspend fun clearTelemetryChunks()

  @Query("DELETE FROM telemetry_frames WHERE id IN (:ids)")
  suspend fun deleteFramesByIds(ids: List<Long>)

  /**
   * @parity /modules/vescape-core/ios/telemetry/TelemetryChunkStore.swift `closedTelemetryMinutes`
   */
  @Query("""
    SELECT DISTINCT board_id AS boardId, (captured_at_ms / 60000) * 60000 AS minuteStartMs FROM telemetry_frames
    WHERE captured_at_ms < :beforeMs ORDER BY minuteStartMs
  """)
  suspend fun closedTelemetryMinutes(beforeMs: Long): List<TelemetryMinuteKey>

  @Query("SELECT EXISTS(SELECT 1 FROM telemetry_frames WHERE captured_at_ms < :beforeMs LIMIT 1)")
  suspend fun hasClosedTelemetryMinute(beforeMs: Long): Boolean

  @Transaction
  suspend fun getFrames(fromMs: Long, toMs: Long, boardId: String?, limit: Int): List<TelemetryFrameEntity> =
    readTelemetryFramesImpl(fromMs, toMs, boardId, boardId == null, Long.MIN_VALUE, Long.MIN_VALUE, limit)

  @Transaction
  suspend fun getAnchoredFrames(fromMs: Long, toMs: Long, boardId: String?, limit: Int): List<TelemetryFrameEntity> {
    val allBoards = boardId == null
    val anchor = telemetryAnchorMs(fromMs + 1, boardId, allBoards)
    val prefix = if (anchor == null || anchor >= fromMs) emptyList() else
      readTelemetryFramesImpl(anchor, fromMs - 1, boardId, allBoards, Long.MIN_VALUE, Long.MIN_VALUE, Int.MAX_VALUE)
    return prefix + readTelemetryFramesImpl(fromMs, toMs, boardId, allBoards, Long.MIN_VALUE, Long.MIN_VALUE, limit)
  }

  @Transaction
  suspend fun sealTelemetryMinute(boardId: String?, minuteStartMs: Long): Int =
    sealTelemetryMinuteImpl(boardId, minuteStartMs)

  @Transaction
  suspend fun drainMinutes(drain: MinuteDrain, keys: List<TelemetryMinuteKey>, nowMs: Long, gapMs: Long): MinuteDrainBatch? =
    drainMinutesImpl(drain, keys, nowMs, gapMs)

  @Query(
    """
    SELECT DISTINCT board_id FROM telemetry_frames
    WHERE captured_at_ms >= :fromMs
      AND captured_at_ms <= :toMs
      AND board_id IS NOT NULL
    ORDER BY board_id ASC
    """,
  )
  suspend fun getBoardIdsInRange(fromMs: Long, toMs: Long): List<String>

  @Query(
    """
    SELECT * FROM telemetry_frames
    WHERE captured_at_ms >= :fromMs
      AND captured_at_ms <= :toMs
      AND board_id = :boardId
    ORDER BY captured_at_ms ASC
    LIMIT 1
    """,
  )
  suspend fun getFirstFrameInRange(
    fromMs: Long,
    toMs: Long,
    boardId: String,
  ): TelemetryFrameEntity?

  @Query("SELECT (SELECT COUNT(*) FROM telemetry_frames) + (SELECT IFNULL(SUM(sample_count), 0) FROM telemetry_chunks)")
  suspend fun countFrames(): Long

  @Query("SELECT MIN(at) FROM (SELECT MIN(captured_at_ms) AS at FROM telemetry_frames UNION ALL SELECT MIN(first_at_ms) FROM telemetry_chunks)")
  suspend fun firstFrameAt(): Long?

  @Query("SELECT MAX(at) FROM (SELECT MAX(captured_at_ms) AS at FROM telemetry_frames UNION ALL SELECT MAX(last_at_ms) FROM telemetry_chunks)")
  suspend fun lastFrameAt(): Long?

  /**
   * @parity /modules/vescape-core/ios/telemetry/TelemetryMaintenancePersistence.swift `lastSampleAtOrBefore`
   */
  @Query(
    """
    SELECT MAX(at) FROM (
      SELECT MAX(captured_at_ms) AS at FROM telemetry_frames WHERE captured_at_ms <= :nowMs
      UNION ALL SELECT MAX(MIN(last_at_ms, :nowMs)) FROM telemetry_chunks WHERE first_at_ms <= :nowMs
      UNION ALL SELECT MAX(fix_at_ms) FROM ride_track_points WHERE fix_at_ms <= :nowMs
      UNION ALL SELECT MAX(MIN(last_at_ms, :nowMs)) FROM ride_track_chunks WHERE first_at_ms <= :nowMs
    )
    """
  )
  suspend fun lastSampleAtOrBefore(nowMs: Long): Long?

  /**
   * @parity /modules/vescape-core/ios/telemetry/TelemetryMaintenancePersistence.swift `pruneDiagnosticEvents`
   */
  @Query(
    "DELETE FROM diagnostic_events WHERE id IN " +
      "(SELECT id FROM diagnostic_events WHERE occurred_at_ms < :beforeMs " +
      "AND (NOT EXISTS (SELECT 1 FROM sync_binding) " +
      "OR NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'syncRidesEnabled' AND value_json = 'true') " +
      "OR id <= COALESCE((SELECT uploaded_seq FROM sync_cursors WHERE table_name = 'diagnostic_events'), 0)) LIMIT :limit)",
  )
  suspend fun deleteDiagnosticEventsBatchBefore(beforeMs: Long, limit: Int): Int

  @Query("SELECT COUNT(*) FROM diagnostic_events")
  suspend fun countDiagnosticEvents(): Int

  @Query("DELETE FROM diagnostic_events WHERE id IN (SELECT id FROM diagnostic_events ORDER BY id ASC LIMIT :limit)")
  suspend fun deleteOldestDiagnosticEvents(limit: Int): Int

  @Query(
    """
    DELETE FROM telemetry_frames
    WHERE captured_at_ms >= :fromMs
      AND captured_at_ms <= :toMs
      AND (
        (:boardId IS NOT NULL AND board_id = :boardId)
        OR (:boardId IS NULL AND board_id IS NULL)
      )
    """,
  )
  suspend fun deleteFramesRange(fromMs: Long, toMs: Long, boardId: String?): Int

  @Query(
    """
    DELETE FROM telemetry_markers
    WHERE occurred_at_ms >= :fromMs
      AND occurred_at_ms <= :toMs
      AND (
        (:boardId IS NOT NULL AND board_id = :boardId)
        OR (:boardId IS NULL AND board_id IS NULL)
      )
    """,
  )
  suspend fun deleteMarkersRange(fromMs: Long, toMs: Long, boardId: String?): Int

  @Query(
    """
    DELETE FROM telemetry_minute_buckets
    WHERE last_sample_at_ms >= :fromMs
      AND first_sample_at_ms <= :toMs
      AND board_id = :bucketBoardId
    """,
  )
  suspend fun deleteBucketsRange(fromMs: Long, toMs: Long, bucketBoardId: String): Int

  @Transaction
  suspend fun deleteRange(fromMs: Long, toMs: Long, boardId: String?): Int {
    val frames = deleteFramesRange(fromMs, toMs, boardId) + TelemetryChunks.trim(this, fromMs, toMs, boardId, false)
    deleteMarkersRange(fromMs, toMs, boardId)
    deleteBucketsRange(fromMs, toMs, boardId ?: UNKNOWN_TELEMETRY_BOARD_ID)
    deleteExclusionsRangeForBoard(fromMs, toMs, boardId)
    deleteRideTrackPointsRange(fromMs, toMs, boardId)
    RideTrackChunks.trim(this, fromMs, toMs, boardId, false)
    return frames
  }

  @Query("DELETE FROM telemetry_frames WHERE captured_at_ms >= :fromMs AND captured_at_ms <= :toMs")
  suspend fun deleteFramesRangeAllDevices(fromMs: Long, toMs: Long): Int

  @Query("DELETE FROM telemetry_markers WHERE occurred_at_ms >= :fromMs AND occurred_at_ms <= :toMs")
  suspend fun deleteMarkersRangeAllDevices(fromMs: Long, toMs: Long): Int

  @Query(
    """
    DELETE FROM telemetry_minute_buckets
    WHERE last_sample_at_ms >= :fromMs
      AND first_sample_at_ms <= :toMs
    """,
  )
  suspend fun deleteBucketsRangeAllDevices(fromMs: Long, toMs: Long): Int

  @Transaction
  suspend fun deleteRangeAllDevices(fromMs: Long, toMs: Long): Int {
    val frames = deleteFramesRangeAllDevices(fromMs, toMs) + TelemetryChunks.trim(this, fromMs, toMs, null, true)
    deleteMarkersRangeAllDevices(fromMs, toMs)
    deleteBucketsRangeAllDevices(fromMs, toMs)
    deleteExclusionsRange(fromMs, toMs)
    deleteRideTrackPointsRangeAllDevices(fromMs, toMs)
    RideTrackChunks.trim(this, fromMs, toMs, null, true)
    return frames
  }

  /**
   * @parity /modules/vescape-core/ios/telemetry/TelemetryMaintenancePersistence.swift `deleteRanges`
   */
  @Transaction
  suspend fun deleteRanges(ranges: List<TelemetryTimeRange>, boardId: String?, allBoards: Boolean): Int {
    recordTelemetryRangeDeletes(TelemetryRangeScope.of(boardId, allBoards), ranges)
    return deleteRangesUnlogged(ranges, boardId, allBoards)
  }

  /**
   * @parity /modules/vescape-core/ios/telemetry/TelemetryMaintenancePersistence.swift `deleteRangesUnlogged`
   */
  @Transaction
  suspend fun deleteRangesUnlogged(ranges: List<TelemetryTimeRange>, boardId: String?, allBoards: Boolean): Int =
    ranges.sumOf { range ->
      if (allBoards) deleteRangeAllDevices(range.startMs, range.endMs)
      else deleteRange(range.startMs, range.endMs, boardId)
    }

  @Transaction
  suspend fun deleteBoardRanges(rangesByBoard: Map<String?, List<TelemetryTimeRange>>): Int =
    rangesByBoard.entries.sumOf { (boardId, ranges) -> deleteRanges(ranges, boardId, allBoards = false) }

  @Query("DELETE FROM telemetry_frames")
  suspend fun clearFrames()

  @Query("DELETE FROM telemetry_markers")
  suspend fun clearMarkers()

  @Query("DELETE FROM telemetry_minute_buckets")
  suspend fun clearBuckets()

  @Query("DELETE FROM diagnostic_events")
  suspend fun clearDiagnosticEvents()

  @Transaction
  suspend fun clearAll() {
    clearFrames()
    clearTelemetryChunks()
    clearMarkers()
    clearBuckets()
    clearDiagnosticEvents()
    clearExclusions()
    clearRideTrackPoints()
    clearRideTrackChunks()
    clearWeatherObservations()
    forgetTelemetryStorage()
    deleteAppSettingRow(RIDE_SUMMARIES_DIRTY_RANGE_KEY)
  }

  /**
   * @parity /modules/vescape-core/ios/telemetry/TelemetryMaintenancePersistence.swift `clear`
   */
  @Transaction
  suspend fun clearExcept(
    protectedRanges: List<TelemetryTimeRange>,
    nowMs: Long = System.currentTimeMillis(),
  ) {
    val requested = TelemetryTimeRange(Long.MIN_VALUE, Long.MAX_VALUE)
    val deleted = subtractProtectedTelemetryRanges(requested, protectedRanges)
    val recorded = subtractProtectedTelemetryRanges(TelemetryTimeRange(0L, nowMs), protectedRanges)
    recordTelemetryRangeDeletes(TelemetryRangeScope.All, recorded, nowMs)
    rotateExternalIngestEpoch()
    if (protectedRanges.isEmpty()) return clearAll()
    deleted.forEach { range ->
      deleteRangeAllDevices(range.startMs, range.endMs)
    }
    val weatherProtected = protectedRanges.map {
      TelemetryTimeRange(weatherProtectionStart(it.startMs), it.endMs)
    }
    subtractProtectedTelemetryRanges(requested, weatherProtected).forEach { range ->
      deleteWeatherObservations(range.startMs, range.endMs)
    }
    clearDiagnosticEvents()
    forgetTelemetryStorage()
  }

  /**
   * @parity /modules/vescape-core/ios/telemetry/TelemetryChunkStore.swift `forgetTelemetryStorage`
   */
  @Query("DELETE FROM app_settings WHERE key IN ('maintenanceJob.telemetryStorage', 'maintenanceJob.telemetryBacklogDrain')")
  suspend fun forgetTelemetryStorage()

  @Query("DELETE FROM weather_observations")
  suspend fun clearWeatherObservations()

  @Query("DELETE FROM weather_observations WHERE observed_at_ms >= :startMs AND observed_at_ms <= :endMs")
  suspend fun deleteWeatherObservations(startMs: Long, endMs: Long)

  /** @parity /modules/vescape-core/ios/telemetry/WeatherObservations.swift `latestWeatherObservation` */
  @Query("SELECT * FROM weather_observations WHERE observed_at_ms <= :atMs ORDER BY observed_at_ms DESC LIMIT 1")
  suspend fun getLatestWeatherObservation(atMs: Long): WeatherObservationEntity?

  @Insert(onConflict = OnConflictStrategy.IGNORE)
  suspend fun insertWeatherObservation(row: WeatherObservationEntity): Long

  /**
   * @parity /modules/vescape-core/ios/telemetry/WeatherObservations.swift `weatherObservationsSpanning`
   */
  @Query(
    """
    SELECT * FROM weather_observations
    WHERE observed_at_ms <= :endMs
      AND observed_at_ms >= COALESCE(
        (SELECT MAX(observed_at_ms) FROM weather_observations WHERE observed_at_ms <= :startMs),
        :startMs)
    ORDER BY observed_at_ms
    """,
  )
  suspend fun getWeatherObservationsSpanning(startMs: Long, endMs: Long): List<WeatherObservationEntity>

  /**
   * @parity /modules/vescape-core/ios/telemetry/WeatherObservations.swift `storeWeatherObservation`
   */
  @Transaction
  suspend fun storeWeatherObservation(observation: WeatherObservation, force: Boolean): Boolean {
    val previous = getLatestWeatherObservation(observation.observedAtMs)?.toObservation()
    if (!shouldStoreWeatherObservation(previous, observation, force)) return false
    return insertWeatherObservation(WeatherObservationEntity.of(observation)) != -1L
  }

  @Transaction
  suspend fun weatherBackfillPage(cursor: WeatherBackfillCursor, nowMs: Long, gapMs: Long): WeatherBackfillPage =
    weatherBackfillPageImpl(cursor, nowMs, gapMs)

  @Transaction
  suspend fun storeWeatherBackfill(segments: List<WeatherBackfillSegment>, samples: List<WeatherObservation>): List<Boolean> =
    storeWeatherBackfillImpl(segments, samples)

  // @parity /modules/vescape-core/ios/telemetry/RideWeatherBackfill.swift `weatherBackfillBuckets`
  @Query("""
    SELECT * FROM telemetry_minute_buckets
    WHERE bucket_start_ms >= :fromMs AND bucket_start_ms < :beforeMs
    ORDER BY bucket_start_ms, board_id LIMIT :limit
  """)
  suspend fun getWeatherBackfillBuckets(fromMs: Long, beforeMs: Long, limit: Int): List<TelemetryMinuteBucketEntity>

  @Transaction
  suspend fun rebuildRideSummariesChunk(
    fromMs: Long,
    context: RideSummariesContext,
    config: MetricSanitizerConfig,
    gapMs: Long,
    nowMs: Long,
  ): RideSummariesChunkResult = rebuildRideSummariesChunkImpl(fromMs, context, config, gapMs, nowMs)

  @Transaction
  suspend fun rideSummariesRangeWindows(range: RideSummariesDirtyRange): List<RideSummariesWindow> =
    rideSummariesRangeWindowsImpl(range)

  @Transaction
  suspend fun rebuildRideSummariesRangeStep(
    window: RideSummariesWindow?,
    finishing: RideSummariesDirtyRange?,
    config: MetricSanitizerConfig,
    nowMs: Long,
  ): Boolean = rebuildRideSummariesRangeStepImpl(window, finishing, config, nowMs)

  @Transaction
  suspend fun mergeExternalBatch(
    batch: DecodedExternalBatch,
    epoch: String,
    nowMs: Long,
    liveFaultId: (boardId: String) -> String?,
    isRecording: () -> Boolean,
  ): ExternalChunkIngestResult = mergeExternalBatchImpl(batch, epoch, nowMs, liveFaultId, isRecording)

  /** @parity /modules/vescape-core/ios/telemetry/ExternalIngestLedger.swift `externalIngestEpoch` */
  suspend fun externalIngestEpoch(): String = storedExternalIngestEpoch() ?: ensureExternalIngestEpoch()

  @Transaction
  suspend fun ensureExternalIngestEpoch(): String = ensureExternalIngestEpochImpl()

  @Query(ROTATE_EXTERNAL_INGEST_EPOCH_SQL)
  suspend fun rotateExternalIngestEpoch()

  @Query("SELECT outcome FROM external_ingest_batches WHERE batch_id = :batchId")
  suspend fun externalBatchOutcome(batchId: String): String?

  @Insert(onConflict = OnConflictStrategy.IGNORE)
  suspend fun insertExternalIngestBatches(batches: List<ExternalIngestBatchEntity>)

  @Query("DELETE FROM external_ingest_batches WHERE recorded_at_ms < :beforeMs")
  suspend fun deleteExternalIngestBatchesBefore(beforeMs: Long): Int

  @Transaction
  suspend fun publishWeatherBackfill(expected: WeatherBackfillMark, doneThroughMs: Long, nowMs: Long): Boolean =
    publishWeatherBackfillImpl(expected, doneThroughMs, nowMs)

  @Query("SELECT * FROM telemetry_minute_buckets WHERE bucket_start_ms >= :fromMs AND bucket_start_ms < :toMs")
  suspend fun getBucketsRange(fromMs: Long, toMs: Long): List<TelemetryMinuteBucketEntity>

  @Delete
  suspend fun deleteBuckets(buckets: List<TelemetryMinuteBucketEntity>)

  @Query("DELETE FROM metric_exclusion_ranges WHERE id = :id")
  suspend fun deleteExclusionRange(id: Long)

  @Query("SELECT MIN(captured_at_ms) FROM telemetry_frames WHERE captured_at_ms >= :fromMs")
  suspend fun firstBufferFrameAtOrAfter(fromMs: Long): Long?

  suspend fun firstFrameAtOrAfter(fromMs: Long): Long? = firstTelemetrySampleAtOrAfter(fromMs)

  /** @parity /modules/vescape-core/ios/telemetry/RideTrackChunkStore.swift `latestRideTrackAtBefore` */
  @Query("""
    SELECT MAX(at) FROM (
      SELECT MAX(fix_at_ms) AS at FROM ride_track_points WHERE fix_at_ms < :beforeMs
      UNION ALL SELECT MAX(minute_start_ms) FROM ride_track_chunks WHERE minute_start_ms < :beforeMs
    )
  """)
  suspend fun latestRideTrackAtBefore(beforeMs: Long): Long?

  @Query("SELECT MIN(fix_at_ms) FROM ride_track_points WHERE fix_at_ms >= :fromMs")
  suspend fun firstBufferedRideTrackAtOrAfter(fromMs: Long): Long?

  suspend fun firstRideTrackAtOrAfter(fromMs: Long): Long? =
    listOfNotNull(firstBufferedRideTrackAtOrAfter(fromMs), RideTrackChunks.firstAtOrAfter(this, fromMs)).minOrNull()

  @Query("SELECT EXISTS(SELECT 1 FROM telemetry_frames WHERE captured_at_ms = :atMs AND board_id IS :boardId)")
  suspend fun bufferFrameExists(atMs: Long, boardId: String?): Boolean

  suspend fun frameExists(atMs: Long, boardId: String?): Boolean = telemetrySampleExists(atMs, boardId)

  @Query("SELECT EXISTS(SELECT 1 FROM ride_track_points WHERE fix_at_ms = :fixAtMs AND board_key IS $BOARD_KEY_OF_BOARD_ID)")
  suspend fun bufferedRideTrackPointExists(fixAtMs: Long, boardId: String?): Boolean

  suspend fun rideTrackPointExists(fixAtMs: Long, boardId: String?): Boolean =
    bufferedRideTrackPointExists(fixAtMs, boardId) || RideTrackChunks.contains(this, fixAtMs, boardId)

  @Query("SELECT * FROM boards WHERE deleted_at IS NULL ORDER BY created_at ASC")
  suspend fun getBoards(): List<BoardEntity>

  @Query("SELECT * FROM boards WHERE id = :id LIMIT 1")
  suspend fun getBoard(id: String): BoardEntity?

  @Insert
  suspend fun insertNewBoardRow(board: BoardEntity)

  @Query("""UPDATE boards SET name = :name, ble_id = :bleId, created_at = :createdAt, deleted_at = :deletedAt
    WHERE id = :id""")
  suspend fun updateBoardRow(id: String, name: String, bleId: String?, createdAt: Long, deletedAt: Long?): Int

  /**
   * @parity /modules/vescape-core/ios/telemetry/BoardSettingsPersistence.swift `saveBoardRow`
   */
  @Transaction
  suspend fun saveBoardRow(board: BoardEntity) {
    if (updateBoardRow(board.id, board.name, board.bleId, board.createdAt, board.deletedAt) == 0) {
      insertNewBoardRow(board.copy(key = 0))
    }
  }

  @Query("SELECT deleted_at FROM boards WHERE id = :id")
  suspend fun getBoardDeletedAt(id: String): Long?

  @Transaction
  suspend fun upsertBoard(board: BoardEntity) {
    saveBoardRow(board.copy(deletedAt = board.deletedAt ?: getBoardDeletedAt(board.id)))
  }

  @Query("SELECT id, name FROM boards")
  suspend fun getBoardNames(): List<BoardNameRow>

  @Query("SELECT * FROM board_settings WHERE board_id = :boardId AND key = :key LIMIT 1")
  suspend fun getBoardSetting(boardId: String, key: String): BoardSettingEntity?

  @Query("SELECT * FROM board_settings WHERE board_id = :boardId")
  suspend fun getBoardSettings(boardId: String): List<BoardSettingEntity>

  @Query("SELECT * FROM board_settings WHERE board_id IN (:boardIds)")
  suspend fun getBoardSettings(boardIds: List<String>): List<BoardSettingEntity>

  @Insert(onConflict = OnConflictStrategy.REPLACE)
  suspend fun upsertBoardSetting(setting: BoardSettingEntity)

  @Query("DELETE FROM board_settings WHERE board_id = :boardId AND key = :key")
  suspend fun deleteBoardSettingRow(boardId: String, key: String): Int

  @Transaction
  suspend fun deleteBoardSetting(boardId: String, key: String) {
    if (deleteBoardSettingRow(boardId, key) > 0) recordSyncAction(SyncAction.BoardSetting(boardId, key))
  }

  /**
   * @parity /modules/vescape-core/ios/telemetry/BoardSettingsPersistence.swift `upsertBoard`
   */
  @Transaction
  suspend fun upsertBoardWithSettings(
    board: BoardEntity,
    settings: List<BoardSettingEntity>,
    deletedKeys: List<String>,
    alerts: List<AlertRuleEntity>,
  ) {
    upsertBoard(board)
    deletedKeys.forEach { deleteBoardSetting(board.id, it) }
    settings.forEach { upsertBoardSetting(it) }
    if (alerts.isEmpty()) return
    require(getBoardDeletedAt(board.id) == null) { "Board not found" }
    alerts.forEach { upsertAlertRule(it) }
  }

  /** @parity /modules/vescape-core/ios/telemetry/AlertPresetPersistence.swift `apply` */
  @Transaction
  suspend fun applyAlertPreset(boardId: String, metric: String, level: String?, geiger: String?, match: Boolean?) {
    AlertPresetPersistence.apply(this, boardId, metric, level, geiger, match)
  }

  @Transaction
  suspend fun saveNewerLastBattery(boardId: String, percent: Double, voltage: Double?, atMs: Long, nowMs: Long): Boolean =
    saveNewerLastBatteryImpl(boardId, percent, voltage, atMs, nowMs)

  @Transaction
  suspend fun saveNewerLastOdometer(boardId: String, meters: Double, atMs: Long, nowMs: Long): Boolean =
    saveNewerLastOdometerImpl(boardId, meters, atMs, nowMs)

  @Query("DELETE FROM board_settings WHERE board_id = :boardId")
  suspend fun deleteBoardSettings(boardId: String)

  @Transaction
  suspend fun deleteBoardWithSettings(id: String, deletedAt: Long) {
    val board = getBoard(id)?.takeIf { it.deletedAt == null } ?: return
    deleteBoardSettings(id)
    stampBoardWarningClearances(id, deletedAt)
    deleteBoardWarnings(id)
    deleteAlertRules(id)
    deleteBoardConfigValues(id)
    deleteBoardConfigChangeNotice(id)
    saveBoardRow(board.copy(deletedAt = deletedAt))
    recordSyncAction(SyncAction.Board(id), deletedAt)
  }

  @Query("SELECT * FROM alerts WHERE board_id = :boardId ORDER BY created_at ASC")
  suspend fun getAlertRules(boardId: String): List<AlertRuleEntity>

  @Insert(onConflict = OnConflictStrategy.REPLACE)
  suspend fun upsertAlertRule(rule: AlertRuleEntity)

  @Query("UPDATE alerts SET enabled = :enabled WHERE board_id = :boardId AND id = :id")
  suspend fun setAlertRuleEnabled(boardId: String, id: String, enabled: Boolean)

  @Query("DELETE FROM alerts WHERE board_id = :boardId AND id = :id")
  suspend fun deleteAlertRuleRow(boardId: String, id: String): Int

  @Transaction
  suspend fun deleteAlertRule(boardId: String, id: String) {
    if (deleteAlertRuleRow(boardId, id) > 0) recordSyncAction(SyncAction.Alert(boardId, id))
  }

  @Query("DELETE FROM alerts WHERE board_id = :boardId")
  suspend fun deleteAlertRules(boardId: String)

  @Query("SELECT * FROM app_settings")
  suspend fun getAllAppSettings(): List<AppSettingEntity>

  @Query("SELECT * FROM app_settings WHERE key = :key LIMIT 1")
  suspend fun getAppSetting(key: String): AppSettingEntity?

  @Insert(onConflict = OnConflictStrategy.REPLACE)
  suspend fun upsertAppSetting(setting: AppSettingEntity)

  /** @parity /modules/vescape-core/ios/telemetry/BoardSettingsPersistence.swift `updateDistanceUnit` */
  @Transaction
  suspend fun updateDistanceUnit(units: String) {
    require(units in setOf("km", "mi")) { "Invalid distance unit" }
    upsertAppSetting(AppSettingEntity("distanceUnit", JSONObject.quote(units), System.currentTimeMillis()))
  }

  @Query("DELETE FROM app_settings WHERE key = :key")
  suspend fun deleteAppSettingRow(key: String): Int

  @Transaction
  suspend fun deleteAppSetting(key: String) {
    if (deleteAppSettingRow(key) > 0) recordSyncAction(SyncAction.AppSetting(key))
  }

  @Transaction
  suspend fun replaceAppSettings(settings: List<AppSettingEntity?>, keys: List<String>) {
    require(settings.size == keys.size)
    settings.zip(keys).forEach { (setting, key) ->
      if (setting == null) deleteAppSetting(key) else upsertAppSetting(setting)
    }
  }

  // @parity /modules/vescape-core/ios/telemetry/TuneProfileStore.swift
  @Query("SELECT * FROM tune_profiles WHERE board_id = :boardId ORDER BY created_at ASC")
  suspend fun getStoredTuneProfilesByBoard(boardId: String): List<TuneProfileEntity>

  suspend fun getTuneProfilesByBoard(boardId: String, refloatBaseVersion: String): List<TuneProfileEntity> {
    val compatibility = tuneCompatibilityVersion(refloatBaseVersion) ?: return emptyList()
    return getStoredTuneProfilesByBoard(boardId).filter { tuneCompatibilityVersion(it.refloatBaseVersion) == compatibility }
  }

  @Query("SELECT * FROM tune_profiles WHERE id = :id LIMIT 1")
  suspend fun getTuneProfile(id: String): TuneProfileEntity?

  @Query("DELETE FROM tune_profiles WHERE id = :id")
  suspend fun deleteTuneProfile(id: String)

  @Query("UPDATE tune_profiles SET name = :name, icon = :icon, color = :color, updated_at = :updatedAt WHERE id = :profileId")
  suspend fun updateProfileMetadata(
    profileId: String,
    name: String,
    icon: String,
    color: String,
    updatedAt: Long,
  ): Int

  @Insert(onConflict = OnConflictStrategy.REPLACE)
  suspend fun upsertTuneProfile(profile: TuneProfileEntity)

  @Insert(onConflict = OnConflictStrategy.IGNORE)
  suspend fun insertTuneProfile(profile: TuneProfileEntity): Long

  suspend fun countTuneProfilesForBoard(boardId: String, refloatBaseVersion: String): Int =
    getTuneProfilesByBoard(boardId, refloatBaseVersion).size

  @Transaction
  suspend fun createTuneProfile(profile: TuneProfileEntity): TuneProfileEntity {
    upsertTuneProfile(profile)
    return getTuneProfile(profile.id) ?: throw IllegalStateException("Tune Profile disappeared during save: ${profile.id}")
  }

  @Query("UPDATE tune_profiles SET fields_json = :fieldsJson, updated_at = :updatedAt WHERE id = :profileId")
  suspend fun updateProfileFields(profileId: String, fieldsJson: String, updatedAt: Long): Int

  @Transaction
  suspend fun saveTuneProfile(profileId: String, fieldsJson: String, updatedAt: Long): TuneProfileEntity {
    getTuneProfile(profileId) ?: throw IllegalArgumentException("Tune Profile not found: $profileId")
    updateProfileFields(profileId, fieldsJson, updatedAt)
    return getTuneProfile(profileId) ?: throw IllegalStateException("Tune Profile disappeared during save: $profileId")
  }

  @Transaction
  suspend fun deleteTuneProfileSafe(profileId: String) {
    val profile = getTuneProfile(profileId) ?: throw IllegalArgumentException("Tune Profile not found: $profileId")
    if (countTuneProfilesForBoard(profile.boardId, profile.refloatBaseVersion) <= 1) {
      throw IllegalStateException("Cannot delete the last profile for a board")
    }
    deleteTuneProfile(profileId)
    recordSyncAction(SyncAction.TuneProfile(profileId))
  }

  @Transaction
  suspend fun insertTuneProfileIfBoardHasNone(profile: TuneProfileEntity): TuneProfileEntity? {
    if (countTuneProfilesForBoard(profile.boardId, profile.refloatBaseVersion) > 0) return null
    val inserted = insertTuneProfile(profile)
    if (inserted == -1L) return null
    return profile
  }

  // @parity /modules/vescape-core/ios/warnings/BoardWarningStore.swift

  @Query("SELECT * FROM board_warnings WHERE board_id = :boardId AND kind = :kind LIMIT 1")
  suspend fun getBoardWarning(boardId: String, kind: String): BoardWarningEntity?

  @Query("SELECT * FROM board_warnings WHERE board_id = :boardId ORDER BY first_detected_at ASC")
  suspend fun getBoardWarnings(boardId: String): List<BoardWarningEntity>

  @Query("SELECT * FROM board_warnings ORDER BY board_id ASC, first_detected_at ASC")
  suspend fun getAllBoardWarnings(): List<BoardWarningEntity>

  @Insert(onConflict = OnConflictStrategy.REPLACE)
  suspend fun upsertBoardWarning(warning: BoardWarningEntity)

  @Query("DELETE FROM board_warnings WHERE board_id = :boardId AND kind = :kind")
  suspend fun deleteBoardWarningRow(boardId: String, kind: String): Int

  @Query("DELETE FROM board_warnings WHERE board_id = :boardId")
  suspend fun deleteBoardWarnings(boardId: String): Int

  /** @parity /modules/vescape-core/ios/warnings/BoardWarningStore.swift `clearance` */
  @Query("SELECT cleared_at FROM board_warning_clearances WHERE board_id = :boardId AND kind = :kind")
  suspend fun getBoardWarningClearance(boardId: String, kind: String): Long?

  /** @parity /modules/vescape-core/ios/warnings/BoardWarningStore.swift `stampClearance` */
  @Query("""
    INSERT OR REPLACE INTO board_warning_clearances (board_id, kind, cleared_at)
    VALUES (:boardId, :kind, MAX(:clearedAt, IFNULL(
      (SELECT cleared_at FROM board_warning_clearances WHERE board_id = :boardId AND kind = :kind), 0)))
  """)
  suspend fun stampBoardWarningClearance(boardId: String, kind: String, clearedAt: Long)

  /** @parity /modules/vescape-core/ios/warnings/BoardWarningStore.swift `stampClearances` */
  @Query("""
    INSERT OR REPLACE INTO board_warning_clearances (board_id, kind, cleared_at)
    SELECT w.board_id, w.kind, MAX(:clearedAt, IFNULL(c.cleared_at, 0)) FROM board_warnings w
    LEFT JOIN board_warning_clearances c ON c.board_id = w.board_id AND c.kind = w.kind
    WHERE w.board_id = :boardId
  """)
  suspend fun stampBoardWarningClearances(boardId: String, clearedAt: Long)

  @Transaction
  suspend fun deleteBoardWarning(boardId: String, kind: String, clearedAt: Long = System.currentTimeMillis()): Int {
    stampBoardWarningClearance(boardId, kind, clearedAt)
    return deleteBoardWarningRow(boardId, kind)
      .also { if (it > 0) recordSyncAction(SyncAction.BoardWarning(boardId, kind), clearedAt) }
  }

  @Transaction
  suspend fun clearBoardWarnings(boardId: String, clearedAt: Long = System.currentTimeMillis()): Int =
    getBoardWarnings(boardId).sumOf { deleteBoardWarning(boardId, it.kind, clearedAt) }

  // @parity /modules/vescape-core/ios/telemetry/AccessoryPersistence.swift

  @Query("SELECT * FROM accessories ORDER BY enrolled_at ASC")
  suspend fun getAccessories(): List<SavedAccessoryEntity>

  @Query("SELECT * FROM accessories WHERE accessory_id = :accessoryId LIMIT 1")
  suspend fun getAccessory(accessoryId: String): SavedAccessoryEntity?

  @Insert(onConflict = OnConflictStrategy.REPLACE)
  suspend fun upsertAccessory(accessory: SavedAccessoryEntity)

  @Query("DELETE FROM accessories WHERE accessory_id = :accessoryId")
  suspend fun deleteAccessory(accessoryId: String): Int

  @Transaction
  suspend fun forgetAccessory(accessoryId: String): Int {
    deleteGroundClearances(accessoryId)
    deleteBrakeLights(accessoryId)
    deleteAccessoryCapabilitySettings(accessoryId)
    return deleteAccessory(accessoryId).also { if (it > 0) recordSyncAction(SyncAction.Accessory(accessoryId)) }
  }

  @Query("UPDATE accessories SET capabilities_json = :capabilitiesJson WHERE accessory_id = :accessoryId")
  suspend fun adoptAccessoryCapabilities(accessoryId: String, capabilitiesJson: String): Int

  @Query("SELECT * FROM accessory_brake_light ORDER BY accessory_id, capability_id")
  suspend fun getBrakeLights(): List<AccessoryBrakeLightEntity>

  @Query("SELECT * FROM accessory_capability_settings ORDER BY accessory_id, capability_id")
  suspend fun getAccessoryCapabilitySettings(): List<AccessoryCapabilitySettingsEntity>

  @Insert(onConflict = OnConflictStrategy.REPLACE)
  suspend fun upsertAccessoryCapabilitySettings(settings: AccessoryCapabilitySettingsEntity)

  @Transaction
  suspend fun saveAccessoryCapabilitySettings(settings: AccessoryCapabilitySettingsEntity) {
    check(getAccessory(settings.accessoryId) != null) { "Accessory is no longer enrolled" }
    upsertAccessoryCapabilitySettings(settings)
  }

  @Query("DELETE FROM accessory_capability_settings WHERE accessory_id = :accessoryId")
  suspend fun deleteAccessoryCapabilitySettings(accessoryId: String): Int

  @Insert(onConflict = OnConflictStrategy.REPLACE)
  suspend fun upsertBrakeLight(settings: AccessoryBrakeLightEntity)

  @Transaction
  suspend fun saveBrakeLight(settings: AccessoryBrakeLightEntity) {
    check(getAccessory(settings.accessoryId) != null) { "Accessory is no longer enrolled" }
    upsertBrakeLight(settings)
  }

  @Query("DELETE FROM accessory_brake_light WHERE accessory_id = :accessoryId")
  suspend fun deleteBrakeLights(accessoryId: String): Int

  // @parity /modules/vescape-core/ios/telemetry/AccessoryPersistence.swift `groundClearances`

  @Query("SELECT * FROM accessory_ground_clearance ORDER BY accessory_id ASC, capability_id ASC")
  suspend fun getGroundClearances(): List<AccessoryGroundClearanceEntity>

  @Query(
    "SELECT * FROM accessory_ground_clearance WHERE accessory_id = :accessoryId AND capability_id = :capabilityId LIMIT 1",
  )
  suspend fun getGroundClearance(accessoryId: String, capabilityId: String): AccessoryGroundClearanceEntity?

  @Insert(onConflict = OnConflictStrategy.REPLACE)
  suspend fun upsertGroundClearance(calibration: AccessoryGroundClearanceEntity)

  @Query(
    "DELETE FROM accessory_ground_clearance WHERE accessory_id = :accessoryId AND capability_id = :capabilityId",
  )
  suspend fun deleteGroundClearance(accessoryId: String, capabilityId: String): Int

  @Transaction
  suspend fun clearGroundClearance(accessoryId: String, capabilityId: String): Int =
    deleteGroundClearance(accessoryId, capabilityId).also {
      if (it > 0) recordSyncAction(SyncAction.AccessoryGroundClearance(accessoryId, capabilityId))
    }

  @Query("DELETE FROM accessory_ground_clearance WHERE accessory_id = :accessoryId")
  suspend fun deleteGroundClearances(accessoryId: String): Int

  @Query(
    """
    UPDATE accessories
    SET name = :name,
        firmware_version = :firmwareVersion,
        protocol_version = :protocolVersion,
        device_id = :deviceId,
        last_connected_at = :connectedAt
    WHERE accessory_id = :accessoryId
    """,
  )
  suspend fun revalidateAccessory(
    accessoryId: String,
    name: String,
    firmwareVersion: String,
    protocolVersion: Int?,
    deviceId: String?,
    connectedAt: Long?,
  ): Int

  // @parity /modules/vescape-core/ios/faults/VescFaultStore.swift

  @Query("SELECT * FROM vesc_fault_occurrences WHERE board_id = :boardId ORDER BY occurred_at DESC, rowid DESC")
  suspend fun getVescFaults(boardId: String): List<VescFaultOccurrenceEntity>

  @Query("SELECT * FROM vesc_fault_occurrences ORDER BY board_id ASC, occurred_at DESC, rowid DESC")
  suspend fun getAllVescFaults(): List<VescFaultOccurrenceEntity>

  @Query("SELECT * FROM vesc_fault_occurrences WHERE id = :id LIMIT 1")
  suspend fun getVescFault(id: String): VescFaultOccurrenceEntity?

  @Query(
    "SELECT * FROM vesc_fault_occurrences WHERE board_id = :boardId AND cleared_at IS NULL " +
      "ORDER BY occurred_at DESC, rowid DESC LIMIT 1",
  )
  suspend fun getOpenVescFault(boardId: String): VescFaultOccurrenceEntity?

  @Insert(onConflict = OnConflictStrategy.IGNORE)
  suspend fun insertVescFault(fault: VescFaultOccurrenceEntity): Long

  @Query("SELECT * FROM vesc_fault_occurrences WHERE board_id = :boardId AND cleared_at IS NULL")
  suspend fun getOpenVescFaults(boardId: String): List<VescFaultOccurrenceEntity>

  /** @parity /modules/vescape-core/ios/faults/VescFaultStore.swift `upsert` */
  @Query("""
    UPDATE vesc_fault_occurrences SET last_observed_at = MAX(last_observed_at, :lastObservedAt),
      cleared_at = COALESCE(MIN(cleared_at, :clearedAt), cleared_at, :clearedAt)
    WHERE id = :id AND (last_observed_at < :lastObservedAt
      OR (:clearedAt IS NOT NULL AND (cleared_at IS NULL OR cleared_at > :clearedAt)))
  """)
  suspend fun updateVescFaultLifecycle(
    id: String,
    lastObservedAt: Long,
    clearedAt: Long?,
  ): Int

  @Transaction
  suspend fun upsertVescFault(fault: VescFaultOccurrenceEntity): Boolean =
    insertVescFault(fault) != -1L || updateVescFaultLifecycle(fault.id, fault.lastObservedAtMs, fault.clearedAtMs) > 0

  @Query("UPDATE vesc_fault_occurrences SET dismissed = :dismissed WHERE id = :id")
  suspend fun setVescFaultDismissed(id: String, dismissed: Boolean): Int

  // @parity /modules/vescape-core/ios/faults/VescFaultCaptureStore.swift

  @Upsert
  suspend fun upsertVescFaultCapture(capture: VescFaultCaptureEntity)

  @Query("SELECT * FROM vesc_fault_captures WHERE occurrence_id = :occurrenceId LIMIT 1")
  suspend fun getVescFaultCapture(occurrenceId: String): VescFaultCaptureEntity?

  @Insert
  suspend fun insertVescFaultCaptureSamples(samples: List<VescFaultCaptureSampleEntity>)

  @Transaction
  suspend fun saveVescFaultCapture(capture: VescFaultCaptureEntity, samples: List<VescFaultCaptureSampleEntity>) {
    upsertVescFaultCapture(capture)
    if (samples.isNotEmpty()) insertVescFaultCaptureSamples(samples)
  }

  @Query(
    "SELECT * FROM vesc_fault_capture_samples WHERE occurrence_id = :occurrenceId " +
      "ORDER BY captured_at ASC, id ASC",
  )
  suspend fun getVescFaultCaptureSamples(occurrenceId: String): List<VescFaultCaptureSampleEntity>

  @Query("SELECT * FROM board_config_values WHERE board_id = :boardId AND refloat_base_version = :refloatBaseVersion LIMIT 1")
  suspend fun getBoardConfigValues(boardId: String, refloatBaseVersion: String): BoardConfigValuesEntity?

  @Query("SELECT * FROM board_config_values WHERE board_id = :boardId ORDER BY captured_at DESC LIMIT 1")
  suspend fun getLatestBoardConfigValues(boardId: String): BoardConfigValuesEntity?

  @Upsert
  suspend fun upsertBoardConfigValues(values: BoardConfigValuesEntity)

  @Query("DELETE FROM board_config_values WHERE board_id = :boardId")
  suspend fun deleteBoardConfigValues(boardId: String)

  @Insert(onConflict = OnConflictStrategy.IGNORE)
  suspend fun insertBoardConfigSchemaIfAbsent(schema: BoardConfigSchemaEntity)

  @Query("SELECT * FROM board_config_schemas WHERE schema_hash = :schemaHash LIMIT 1")
  suspend fun getBoardConfigSchema(schemaHash: String): BoardConfigSchemaEntity?

  @Query("SELECT COUNT(*) FROM board_config_schemas")
  suspend fun countBoardConfigSchemas(): Int

  @Insert
  suspend fun insertBoardConfigRevision(revision: BoardConfigRevisionEntity): Long

  @Query(
    """
    SELECT id, board_id, refloat_version, schema_hash, package_signature, source, changes_json, tune_profile_id, created_at
    FROM board_config_revisions
    WHERE board_id = :boardId
    ORDER BY created_at DESC, id DESC
    LIMIT :limit
    """,
  )
  suspend fun getBoardConfigRevisionSummaries(boardId: String, limit: Int): List<BoardConfigRevisionSummaryRow>

  @Query("SELECT * FROM board_config_revisions WHERE board_id = :boardId ORDER BY created_at DESC, id DESC LIMIT :limit")
  suspend fun getBoardConfigRevisions(boardId: String, limit: Int): List<BoardConfigRevisionEntity>

  @Query("SELECT * FROM board_config_revisions WHERE board_id = :boardId ORDER BY created_at DESC, id DESC LIMIT 1")
  suspend fun getLatestBoardConfigRevision(boardId: String): BoardConfigRevisionEntity?

  @Query("SELECT * FROM board_config_revisions WHERE id = :id LIMIT 1")
  suspend fun getBoardConfigRevision(id: Long): BoardConfigRevisionEntity?

  @Query("SELECT COUNT(*) FROM board_config_revisions WHERE board_id = :boardId")
  suspend fun countBoardConfigRevisions(boardId: String): Int

  @Query(
    """
    DELETE FROM board_config_revisions
    WHERE id IN (
      SELECT id FROM (
        SELECT id, ROW_NUMBER() OVER (PARTITION BY board_id ORDER BY created_at DESC, id DESC) AS rn
        FROM board_config_revisions
      )
      WHERE rn > :retainPerBoard
    )
    """,
  )
  suspend fun pruneExcessBoardConfigRevisions(retainPerBoard: Int): Int

  @Query(
    """
    DELETE FROM board_config_schemas
    WHERE NOT EXISTS (
      SELECT 1 FROM board_config_revisions r WHERE r.schema_hash = board_config_schemas.schema_hash
    )
    AND NOT EXISTS (
      SELECT 1 FROM board_config_values v WHERE v.schema_hash = board_config_schemas.schema_hash
    )
    """,
  )
  suspend fun deleteUnreferencedBoardConfigSchemas(): Int

  @Transaction
  suspend fun upsertBoardConfigValuesWithSchema(
    values: BoardConfigValuesEntity,
    schema: BoardConfigSchemaEntity?,
  ) {
    if (schema != null) insertBoardConfigSchemaIfAbsent(schema)
    upsertBoardConfigValues(values)
  }

  @Transaction
  suspend fun saveBoardConfigWrite(
    values: BoardConfigValuesEntity,
    schema: BoardConfigSchemaEntity?,
    buildRevision: suspend (BoardConfigRevisionEntity?) -> BoardConfigRevisionEntity?,
  ) {
    if (schema != null) insertBoardConfigSchemaIfAbsent(schema)
    upsertBoardConfigValues(values)
    val latest = getLatestBoardConfigRevision(values.boardId)
    buildRevision(latest)?.let { insertBoardConfigRevision(it) }
  }

  @Query("SELECT * FROM motor_config_values WHERE board_id = :boardId ORDER BY captured_at DESC LIMIT 1")
  suspend fun getLatestMotorConfigValues(boardId: String): MotorConfigValuesEntity?

  @Upsert
  suspend fun upsertMotorConfigValues(values: MotorConfigValuesEntity)

  @Query("DELETE FROM motor_config_values WHERE board_id = :boardId")
  suspend fun deleteMotorConfigValues(boardId: String)

  @Transaction
  suspend fun replaceMotorBaselineAndNotice(
    values: MotorConfigValuesEntity,
    buildNotice: (MotorConfigValuesEntity?, BoardConfigChangeNoticeEntity?, String?) -> BoardConfigChangeNoticeEntity?,
  ): BoardConfigChangeNoticeEntity? {
    val ignoredJson = getBoardSetting(values.boardId, BoardConfigChangeNotice.IGNORED_FIELDS_SETTING_KEY)?.valueJson
    val notice = buildNotice(getLatestMotorConfigValues(values.boardId), getBoardConfigChangeNotice(values.boardId), ignoredJson)
    if (notice != null) upsertBoardConfigChangeNotice(notice)
    upsertMotorConfigValues(values)
    return notice
  }

  @Query("SELECT * FROM board_config_change_notices WHERE board_id = :boardId LIMIT 1")
  suspend fun getBoardConfigChangeNotice(boardId: String): BoardConfigChangeNoticeEntity?

  @Upsert
  suspend fun upsertBoardConfigChangeNotice(notice: BoardConfigChangeNoticeEntity)

  @Query("DELETE FROM board_config_change_notices WHERE board_id = :boardId")
  suspend fun deleteBoardConfigChangeNotice(boardId: String)

  @Transaction
  suspend fun setIgnoredConfigChangeField(
    boardId: String,
    now: Long,
    transform: (String?) -> String?,
  ) {
    val currentJson = getBoardSetting(boardId, BoardConfigChangeNotice.IGNORED_FIELDS_SETTING_KEY)?.valueJson
    val nextJson = transform(currentJson)
    if (nextJson == null) {
      deleteBoardSetting(boardId, BoardConfigChangeNotice.IGNORED_FIELDS_SETTING_KEY)
    } else {
      upsertBoardSetting(BoardSettingEntity(boardId, BoardConfigChangeNotice.IGNORED_FIELDS_SETTING_KEY, nextJson, now))
    }
  }

  @Transaction
  suspend fun clearBoardConfigState(boardId: String) {
    deleteBoardConfigValues(boardId)
    deleteMotorConfigValues(boardId)
    deleteBoardConfigChangeNotice(boardId)
  }

  @Transaction
  suspend fun replaceBaselineAndNotice(
    values: BoardConfigValuesEntity,
    schema: BoardConfigSchemaEntity? = null,
    buildNotice: (BoardConfigValuesEntity?, BoardConfigChangeNoticeEntity?, String?) -> BoardConfigChangeNoticeEntity?,
    buildRevision: suspend (BoardConfigRevisionEntity?) -> BoardConfigRevisionEntity? = { null },
    buildDefaultTuneProfile: () -> TuneProfileEntity? = { null },
    completeTuneProfileFields: ((TuneProfileEntity) -> String?)? = null,
  ): BoardConfigChangeNoticeEntity? {
    if (schema != null) insertBoardConfigSchemaIfAbsent(schema)
    val ignoredJson = getBoardSetting(values.boardId, BoardConfigChangeNotice.IGNORED_FIELDS_SETTING_KEY)?.valueJson
    val notice = buildNotice(getBoardConfigValues(values.boardId, values.refloatBaseVersion), getBoardConfigChangeNotice(values.boardId), ignoredJson)
    if (notice != null) upsertBoardConfigChangeNotice(notice)
    upsertBoardConfigValues(values)
    val latest = getLatestBoardConfigRevision(values.boardId)
    buildRevision(latest)?.let { insertBoardConfigRevision(it) }
    buildDefaultTuneProfile()?.let { insertTuneProfileIfBoardHasNone(it) }
    if (completeTuneProfileFields != null) {
      for (profile in getTuneProfilesByBoard(values.boardId, values.refloatBaseVersion)) {
        completeTuneProfileFields(profile)?.let { updateProfileFields(profile.id, it, profile.updatedAt) }
      }
    }
    return notice
  }

  @Transaction
  suspend fun patchBoardConfigValues(
    boardId: String,
    refloatBaseVersion: String,
    patch: (BoardConfigValuesEntity) -> BoardConfigValuesEntity,
  ) {
    val row = getBoardConfigValues(boardId, refloatBaseVersion) ?: return
    upsertBoardConfigValues(patch(row))
  }

  // @parity /modules/vescape-core/ios/telemetry/FavoriteStore.swift

  @Query("SELECT * FROM favorites ORDER BY start_ms DESC")
  suspend fun getFavorites(): List<FavoriteEntity>

  @Insert
  suspend fun insertFavorite(favorite: FavoriteEntity)

  @Query("SELECT * FROM favorites WHERE id = :id")
  suspend fun getFavorite(id: String): FavoriteEntity?

  @Update
  suspend fun updateFavorite(favorite: FavoriteEntity): Int

  @Query("DELETE FROM favorites WHERE id = :id")
  suspend fun deleteFavoriteRow(id: String): Int

  // @parity /modules/vescape-core/ios/telemetry/FavoriteMediaStore.swift

  @Query("SELECT * FROM favorite_media WHERE favorite_id = :favoriteId ORDER BY created_at, id")
  suspend fun getFavoriteMedia(favoriteId: String): List<FavoriteMediaEntity>

  @Insert
  suspend fun insertFavoriteMedia(media: FavoriteMediaEntity)

  @Query("DELETE FROM favorite_media WHERE id = :id")
  suspend fun deleteFavoriteMedia(id: String): Int

  @Query("DELETE FROM favorite_media WHERE favorite_id = :favoriteId")
  suspend fun deleteFavoriteMediaForFavorite(favoriteId: String): Int

  @Query("DELETE FROM favorite_media WHERE favorite_id NOT IN (SELECT id FROM favorites)")
  suspend fun deleteOrphanFavoriteMedia(): Int

  @Transaction
  suspend fun deleteFavorite(id: String): Int {
    deleteFavoriteMediaForFavorite(id)
    return deleteFavoriteRow(id).also { if (it > 0) recordSyncAction(SyncAction.Favorite(id)) }
  }

  // @parity /modules/vescape-core/ios/database/SyncActionLog.swift `SyncActionLog`

  @Insert
  suspend fun insertSyncAction(action: SyncActionEntity)

  @Query("SELECT * FROM sync_actions ORDER BY id ASC")
  suspend fun getSyncActions(): List<SyncActionEntity>

  @Query(
    """
    SELECT MAX(updated_at) FROM telemetry_minute_buckets
    WHERE last_sample_at_ms >= :fromMs
      AND first_sample_at_ms <= :toMs
      AND (:bucketBoardId IS NULL OR board_id = :bucketBoardId)
    """,
  )
  suspend fun maxBucketUpdatedAt(fromMs: Long, toMs: Long, bucketBoardId: String?): Long?

  suspend fun recordSyncAction(action: SyncAction, deletedAt: Long = System.currentTimeMillis()) {
    SyncActionLog.entity(action, deletedAt)?.let { insertSyncAction(it) }
  }

  suspend fun recordTelemetryRangeDeletes(
    scope: TelemetryRangeScope,
    ranges: List<TelemetryTimeRange>,
    nowMs: Long = System.currentTimeMillis(),
  ) {
    for (range in ranges) {
      val touched = maxBucketUpdatedAt(range.startMs, range.endMs, scope.bucketBoardId) ?: nowMs
      recordSyncAction(SyncAction.TelemetryRange(scope, range.startMs, range.endMs), maxOf(nowMs, touched))
    }
  }
}

private fun TelemetryMinuteBucketEntity.merge(next: TelemetryMinuteBucketEntity): TelemetryMinuteBucketEntity {
  return copy(
    sampleCount = sampleCount + next.sampleCount,
    firstSampleAtMs = minOf(firstSampleAtMs, next.firstSampleAtMs),
    lastSampleAtMs = maxOf(lastSampleAtMs, next.lastSampleAtMs),
    sumAbsSpeedCentiKmh = sumAbsSpeedCentiKmh + next.sumAbsSpeedCentiKmh,
    movingSpeedSampleCount = mergeNullableSums(movingSpeedSampleCount, next.movingSpeedSampleCount),
    sumMovingAbsSpeedCentiKmh = mergeNullableSums(sumMovingAbsSpeedCentiKmh, next.sumMovingAbsSpeedCentiKmh),
    maxAbsSpeedCentiKmh = maxOf(maxAbsSpeedCentiKmh, next.maxAbsSpeedCentiKmh),
    minBatteryVoltageMv = when {
      minBatteryVoltageMv == null -> next.minBatteryVoltageMv
      next.minBatteryVoltageMv == null -> minBatteryVoltageMv
      else -> minOf(minBatteryVoltageMv, next.minBatteryVoltageMv)
    },
    maxMotorCurrentAbsMa = maxOf(maxMotorCurrentAbsMa, next.maxMotorCurrentAbsMa),
    maxBatteryCurrentAbsMa = maxOf(maxBatteryCurrentAbsMa, next.maxBatteryCurrentAbsMa),
    batteryUsedWhMilli = batteryUsedWhMilli + next.batteryUsedWhMilli,
    batteryRegenWhMilli = batteryRegenWhMilli + next.batteryRegenWhMilli,
    maxDutyAbsPermille = maxOf(maxDutyAbsPermille, next.maxDutyAbsPermille),
    firstOdometerCm = when {
      firstOdometerCm == null -> next.firstOdometerCm
      next.firstOdometerCm == null -> firstOdometerCm
      next.firstSampleAtMs < firstSampleAtMs -> next.firstOdometerCm
      else -> firstOdometerCm
    },
    lastOdometerCm = when {
      lastOdometerCm == null -> next.lastOdometerCm
      next.lastOdometerCm == null -> lastOdometerCm
      next.lastSampleAtMs >= lastSampleAtMs -> next.lastOdometerCm
      else -> lastOdometerCm
    },
    gpsPointCount = gpsPointCount + next.gpsPointCount,
    preciseGpsPointCount = preciseGpsPointCount + next.preciseGpsPointCount,
    gpsDistanceCm = gpsDistanceCm + next.gpsDistanceCm,
    maxGpsSpeedCentiMps = when {
      maxGpsSpeedCentiMps == null -> next.maxGpsSpeedCentiMps
      next.maxGpsSpeedCentiMps == null -> maxGpsSpeedCentiMps
      else -> maxOf(maxGpsSpeedCentiMps, next.maxGpsSpeedCentiMps)
    },
    maxTempMosfetDeciC = when {
      maxTempMosfetDeciC == null -> next.maxTempMosfetDeciC
      next.maxTempMosfetDeciC == null -> maxTempMosfetDeciC
      else -> maxOf(maxTempMosfetDeciC, next.maxTempMosfetDeciC)
    },
    maxTempMotorDeciC = when {
      maxTempMotorDeciC == null -> next.maxTempMotorDeciC
      next.maxTempMotorDeciC == null -> maxTempMotorDeciC
      else -> maxOf(maxTempMotorDeciC, next.maxTempMotorDeciC)
    },
    firstLatitudeE7 = when {
      firstLatitudeE7 != null && next.firstSampleAtMs >= firstSampleAtMs -> firstLatitudeE7
      next.firstLatitudeE7 != null -> next.firstLatitudeE7
      else -> firstLatitudeE7
    },
    firstLongitudeE7 = when {
      firstLongitudeE7 != null && next.firstSampleAtMs >= firstSampleAtMs -> firstLongitudeE7
      next.firstLongitudeE7 != null -> next.firstLongitudeE7
      else -> firstLongitudeE7
    },
    firstMovingAtMs = mergeNullableMin(firstMovingAtMs, next.firstMovingAtMs),
    lastMovingAtMs = mergeNullableMax(lastMovingAtMs, next.lastMovingAtMs),
  )
}

private fun mergeNullableSums(a: Int?, b: Int?): Int? {
  if (a == null && b == null) return null
  return (a ?: 0) + (b ?: 0)
}

private fun mergeNullableSums(a: Long?, b: Long?): Long? {
  if (a == null && b == null) return null
  return (a ?: 0L) + (b ?: 0L)
}

private fun mergeNullableMin(a: Long?, b: Long?): Long? {
  if (a == null) return b
  if (b == null) return a
  return minOf(a, b)
}

private fun mergeNullableMax(a: Long?, b: Long?): Long? {
  if (a == null) return b
  if (b == null) return a
  return maxOf(a, b)
}
