package expo.modules.vescapecore.database

import androidx.room.Database
import androidx.room.RoomDatabase

// @parity /modules/vescape-core/ios/database/DatabaseBackupManager.swift `VESCAPE_DATABASE_VERSION`
internal const val VESCAPE_DATABASE_VERSION = 65

@Database(
  entities = [
    RideTrackPointEntity::class,
    TelemetryFrameEntity::class, TelemetryMinuteBucketEntity::class, TelemetryMarkerEntity::class,
    TelemetryChunkEntity::class, RideTrackChunkEntity::class,
    MetricExclusionRangeEntity::class, BoardEntity::class, BoardSettingEntity::class, AlertRuleEntity::class,
    AppSettingEntity::class, TuneProfileEntity::class, DiagnosticEventEntity::class,
    PlaceEntity::class, BoardWarningEntity::class, VescFaultOccurrenceEntity::class,
    VescFaultCaptureEntity::class, VescFaultCaptureSampleEntity::class, FavoriteEntity::class,
    FavoriteMediaEntity::class, BoardConfigValuesEntity::class, BoardConfigSchemaEntity::class,
    BoardConfigRevisionEntity::class,
    MotorConfigValuesEntity::class,
    BoardConfigChangeNoticeEntity::class, SavedAccessoryEntity::class,
    AccessoryGroundClearanceEntity::class,
    AccessoryBrakeLightEntity::class,
    AccessoryCapabilitySettingsEntity::class,
    WeatherObservationEntity::class,
    ExternalIngestBatchEntity::class,
    BoardWarningClearanceEntity::class,
    SyncSequenceEntity::class, SyncCursorEntity::class, SyncBindingEntity::class, SyncActionEntity::class,
    SyncPullCursorEntity::class,
  ],
  version = VESCAPE_DATABASE_VERSION,
  exportSchema = true,
)
abstract class VescapeRoomDatabase : RoomDatabase() {
  abstract fun vescapeDao(): VescapeDao
}
