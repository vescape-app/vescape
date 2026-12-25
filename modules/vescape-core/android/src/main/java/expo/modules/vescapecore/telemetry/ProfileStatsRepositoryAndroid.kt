package expo.modules.vescapecore.telemetry

import android.content.Context
import androidx.room.useReaderConnection
import androidx.room.deferredTransaction
import expo.modules.vescapecore.database.VescapeDao
import expo.modules.vescapecore.database.VescapeDatabase

class ProfileStatsRepository private constructor(private val context: Context) {
  private val database = VescapeDatabase.get(context)

  /** @parity /modules/vescape-core/src/index.ts `ProfileStatsSnapshot` */
  suspend fun getProfileStatsSnapshot(options: Map<String, Any?>): Map<String, Any?> =
    read { dao, gapMs -> readProfileStatsSnapshot(dao, options, gapMs) }

  /** @parity /modules/vescape-core/src/index.ts `getDayStats` */
  suspend fun getDayStats(options: Map<String, Any?>): Map<String, Any?> =
    read { dao, gapMs -> readProfileDayStats(dao, options, gapMs) }

  /** @parity /modules/vescape-core/src/index.ts `getRecentRideStats` */
  suspend fun getRecentRideStats(sinceMs: Long): Map<String, Any?> =
    read { dao, gapMs -> readProfileRecentStats(dao, sinceMs, gapMs) }

  /** @parity /modules/vescape-core/ios/telemetry/ProfileStatsRepository.swift `getRecordingMonths` */
  suspend fun getRecordingMonths(boardId: String, sinceMs: Long, throughMs: Long): List<ProfileStatsMonth> =
    read { dao, gapMs -> readProfileRecordingMonths(dao, boardId, sinceMs, throughMs, gapMs) }

  /** @parity /modules/vescape-core/ios/telemetry/ProfileStatsRepository.swift `getRebuiltMonths` */
  suspend fun getRebuiltMonths(windows: List<RideSummariesWindow>): List<ProfileStatsMonth> =
    read { dao, gapMs -> readProfileRebuiltMonths(dao, windows, gapMs) }

  private suspend fun <T> read(block: suspend (VescapeDao, Long) -> T): T {
    val minutes = AppDataRepository.get(context).getSettings()["rideSplitGapMinutes"] as? Number
    val gapMs = (minutes?.toLong() ?: DEFAULT_RIDE_SPLIT_GAP_MINUTES.toLong()) * 60_000L
    return database.useReaderConnection { reader ->
      reader.deferredTransaction { block(database.vescapeDao(), gapMs) }
    }
  }

  companion object {
    @Volatile private var instance: ProfileStatsRepository? = null
    fun get(context: Context): ProfileStatsRepository = instance ?: synchronized(this) {
      instance ?: ProfileStatsRepository(context.applicationContext).also { instance = it }
    }
    fun resetForDatabaseSwap() = synchronized(this) { instance = null }
  }
}
