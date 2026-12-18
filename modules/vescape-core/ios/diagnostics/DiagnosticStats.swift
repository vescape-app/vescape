import Foundation
import GRDB

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/diagnostics/DiagnosticStats.kt
/// @parity /modules/vescape-core/src/index.ts `DiagnosticStats`
/// @platform-diff iOS keeps app files in Documents and Application Support (the database included) and
/// cache in Caches and tmp; Android reports `filesDir` and `cacheDir`. iOS has no battery optimization
/// exemption, so `isIgnoringBatteryOptimizations` is null.
enum DiagnosticStats {
  static func collect() throws -> [String: Any] {
    [
      "database": try database(),
      "storage": try storage(),
      "runtime": runtime(),
    ]
  }

  private static func database() throws -> [String: Any] {
    let pool = try VescapeDatabase.requirePool()
    let url = VescapeDatabase.databaseURL
    return try pool.read { db in
      let tables = try String.fetchAll(
        db,
        sql: "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
      )
      var counts: [String: Int64] = [:]
      for table in tables {
        let quoted = table.replacingOccurrences(of: "\"", with: "\"\"")
        counts[table] = try Int64.fetchOne(db, sql: "SELECT COUNT(*) FROM \"\(quoted)\"") ?? 0
      }
      let pageSize = try Int64.fetchOne(db, sql: "PRAGMA page_size") ?? 0
      let freelist = try Int64.fetchOne(db, sql: "PRAGMA freelist_count") ?? 0
      return [
        "tableRowCounts": counts,
        "dbBytes": fileBytes(url?.path),
        "walBytes": fileBytes(url.map { $0.path + "-wal" }),
        "shmBytes": fileBytes(url.map { $0.path + "-shm" }),
        "freelistBytes": freelist * pageSize,
        "schemaVersion": try Int64.fetchOne(db, sql: "PRAGMA user_version") ?? 0,
      ]
    }
  }

  private static func storage() throws -> [String: Any] {
    let fm = FileManager.default
    let documents = fm.urls(for: .documentDirectory, in: .userDomainMask)[0]
    let support = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    let caches = fm.urls(for: .cachesDirectory, in: .userDomainMask)[0]
    return [
      "debugRecordings": bucket([DebugRecordingStore.defaultDirectory()]),
      "media": bucket([FavoriteMediaStore.defaultRootURL]),
      "exports": bucket([DatabaseBackupManager.exportDirectory, DebugRecordingStore.exportDirectory()]),
      "soundPacks": bucket([MySounds.directory]),
      "appFiles": bucket([documents, support]),
      "cache": bucket([caches, fm.temporaryDirectory]),
      "freeDiskBytes": try freeDiskBytes(documents),
    ]
  }

  private static func runtime() -> [String: Any] {
    [
      "deviceModel": deviceModel(),
      "totalRamBytes": Int64(ProcessInfo.processInfo.physicalMemory),
      "appMemoryBytes": appMemoryBytes(),
      "isIgnoringBatteryOptimizations": NSNull(),
    ]
  }

  private static func bucket(_ roots: [URL]) -> [String: Int64] {
    var files: Int64 = 0
    var bytes: Int64 = 0
    for root in roots {
      guard let walker = FileManager.default.enumerator(
        at: root,
        includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey]
      ) else { continue }
      for case let url as URL in walker {
        // intentional-suppression: a file removed mid-walk is not counted
        guard
          let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
          values.isRegularFile == true
        else { continue }
        files += 1
        bytes += Int64(values.fileSize ?? 0)
      }
    }
    return ["fileCount": files, "bytes": bytes]
  }

  private static func fileBytes(_ path: String?) -> Int64 {
    guard let path, FileManager.default.fileExists(atPath: path) else { return 0 }
    // intentional-suppression: a WAL or SHM file checkpointed away between the check and the read is 0 bytes
    let size = (try? FileManager.default.attributesOfItem(atPath: path))?[.size] as? NSNumber
    return size?.int64Value ?? 0
  }

  private static func freeDiskBytes(_ url: URL) throws -> Int64 {
    let values = try url.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
    return values.volumeAvailableCapacityForImportantUsage ?? 0
  }

  private static func deviceModel() -> String {
    var info = utsname()
    uname(&info)
    return withUnsafeBytes(of: &info.machine) { raw in
      String(decoding: raw.prefix { $0 != 0 }, as: UTF8.self)
    }
  }

  private static func appMemoryBytes() -> Int64 {
    var info = task_vm_info_data_t()
    var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<integer_t>.size)
    let result = withUnsafeMutablePointer(to: &info) { pointer in
      pointer.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
        task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
      }
    }
    return result == KERN_SUCCESS ? Int64(info.phys_footprint) : 0
  }
}
