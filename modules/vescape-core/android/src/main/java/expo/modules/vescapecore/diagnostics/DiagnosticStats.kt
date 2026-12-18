package expo.modules.vescapecore.diagnostics

import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.os.Debug
import android.os.PowerManager
import android.os.StatFs
import androidx.annotation.WorkerThread
import androidx.room.PooledConnection
import androidx.room.useReaderConnection
import expo.modules.vescapecore.alerts.MySounds
import expo.modules.vescapecore.database.DATABASE_NAME
import expo.modules.vescapecore.database.DatabaseBackupManager
import expo.modules.vescapecore.database.VescapeDatabase
import expo.modules.vescapecore.recording.DebugRecordingStore
import expo.modules.vescapecore.telemetry.FavoriteMediaStore
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * @parity /modules/vescape-core/ios/diagnostics/DiagnosticStats.swift
 * @parity /modules/vescape-core/src/index.ts `DiagnosticStats`
 */
internal object DiagnosticStats {
  suspend fun collect(context: Context): Map<String, Any?> {
    val app = context.applicationContext
    return withContext(Dispatchers.IO) {
      mapOf(
        "database" to database(app),
        "storage" to storage(app),
        "runtime" to runtime(app),
      )
    }
  }

  private suspend fun database(context: Context): Map<String, Any?> {
    val dbFile = context.getDatabasePath(DATABASE_NAME)
    return VescapeDatabase.get(context).useReaderConnection { reader ->
      val tables = mutableListOf<String>()
      reader.usePrepared(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      ) { statement -> while (statement.step()) tables += statement.getText(0) }
      val counts = tables.associateWith { table ->
        scalar(reader, "SELECT COUNT(*) FROM \"${table.replace("\"", "\"\"")}\"")
      }
      val pageSize = scalar(reader, "PRAGMA page_size")
      mapOf(
        "tableRowCounts" to counts,
        "dbBytes" to fileBytes(dbFile),
        "walBytes" to fileBytes(File(dbFile.path + "-wal")),
        "shmBytes" to fileBytes(File(dbFile.path + "-shm")),
        "freelistBytes" to scalar(reader, "PRAGMA freelist_count") * pageSize,
        "schemaVersion" to scalar(reader, "PRAGMA user_version"),
      )
    }
  }

  private suspend fun scalar(reader: PooledConnection, sql: String): Long =
    reader.usePrepared(sql) { statement -> if (statement.step()) statement.getLong(0) else 0L }

  @WorkerThread
  private fun storage(context: Context): Map<String, Any?> = mapOf(
    "debugRecordings" to bucket(DebugRecordingStore.directory(context)),
    "media" to bucket(FavoriteMediaStore.rootDirectory(context)),
    "exports" to bucket(
      DatabaseBackupManager.exportDirectory(context),
      DebugRecordingStore.exportDirectory(context),
    ),
    "soundPacks" to bucket(MySounds.storageDirectory(context)),
    "appFiles" to bucket(context.filesDir),
    "cache" to bucket(context.cacheDir),
    "freeDiskBytes" to StatFs(context.filesDir.path).availableBytes,
  )

  @WorkerThread
  private fun runtime(context: Context): Map<String, Any?> {
    val memory = ActivityManager.MemoryInfo()
    (context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(memory)
    val appMemory = Debug.MemoryInfo().also(Debug::getMemoryInfo)
    val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
    return mapOf(
      "deviceModel" to "${Build.MANUFACTURER} ${Build.MODEL}",
      "totalRamBytes" to memory.totalMem,
      "appMemoryBytes" to appMemory.totalPss.toLong() * 1024L,
      "isIgnoringBatteryOptimizations" to power.isIgnoringBatteryOptimizations(context.packageName),
    )
  }

  @WorkerThread
  private fun bucket(vararg roots: File): Map<String, Long> {
    var files = 0L
    var bytes = 0L
    roots.forEach { root ->
      root.walkTopDown().filter(File::isFile).forEach { file ->
        files += 1
        bytes += file.length()
      }
    }
    return mapOf("fileCount" to files, "bytes" to bytes)
  }

  @WorkerThread
  private fun fileBytes(file: File): Long = if (file.isFile) file.length() else 0L
}
