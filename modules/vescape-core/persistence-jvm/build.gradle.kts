plugins {
  kotlin("jvm") version "2.1.20"
  id("com.google.devtools.ksp") version "2.1.20-2.0.1"
}
kotlin { jvmToolchain(17) }

val productionRoot = layout.projectDirectory.dir("../android/src/main/java")
val generatedProduction = layout.buildDirectory.dir("generated/production-kotlin")
val extractProductionPersistence by tasks.registering {
  inputs.dir(productionRoot)
  outputs.dir(generatedProduction)
  doLast {
    val output = generatedProduction.get().asFile
    delete(output)
    listOf(
      "expo/modules/vescapecore/alerts/AlertSoundString.kt",
      "expo/modules/vescapecore/alerts/MySoundFileName.kt",
      "expo/modules/vescapecore/telemetry/AlertPresetPersistence.kt",
      "expo/modules/vescapecore/telemetry/AlertPresetGenerator.kt",
      "expo/modules/vescapecore/alerts/SoundPackFileSwap.kt",
      "expo/modules/vescapecore/alerts/SoundSampleQueue.kt",
      "expo/modules/vescapecore/config/BoardConfigChangeNotice.kt",
      "expo/modules/vescapecore/config/BoardConfigFields.kt",
      "expo/modules/vescapecore/config/BoardConfigRevertPlanner.kt",
      "expo/modules/vescapecore/config/BoardConfigValues.kt",
      "expo/modules/vescapecore/config/RefloatConfigEncoder.kt",
      "expo/modules/vescapecore/config/RefloatConfigModels.kt",
      "expo/modules/vescapecore/config/RefloatConfigSchema.kt",
      "expo/modules/vescapecore/config/RefloatConfigFieldDecoder.kt",
      "expo/modules/vescapecore/config/RefloatFieldOverlay.kt",
      "expo/modules/vescapecore/database/DatabaseEntities.kt",
      "expo/modules/vescapecore/weather/WeatherAlertDefaults.kt",
      "expo/modules/vescapecore/navigation/RerouteDistance.kt",
      "expo/modules/vescapecore/telemetry/HistoryGpsProjection.kt",
      "expo/modules/vescapecore/telemetry/RideExport.kt",
      "expo/modules/vescapecore/telemetry/TelemetryChunkCodec.kt",
      "expo/modules/vescapecore/telemetry/TelemetryChunkStore.kt",
      "expo/modules/vescapecore/telemetry/RideBatch.kt",
      "expo/modules/vescapecore/location/GpsAccuracy.kt",
      "expo/modules/vescapecore/database/VescapeDao.kt",
      "expo/modules/vescapecore/telemetry/ConfigPersistence.kt",
      "expo/modules/vescapecore/telemetry/TuneAlertPersistence.kt",
      "expo/modules/vescapecore/telemetry/BoardSettingsPersistence.kt",
      "expo/modules/vescapecore/telemetry/AccessoryPersistence.kt",
      "expo/modules/vescapecore/externalbattery/ExternalBatteryStore.kt",
      "expo/modules/vescapecore/telemetry/RecordingPersistence.kt",
      "expo/modules/vescapecore/telemetry/BucketRoutePreview.kt",
      "expo/modules/vescapecore/database/VescapeRoomDatabase.kt",
      "expo/modules/vescapecore/database/DatabaseUpgradeContract.kt",
      "expo/modules/vescapecore/database/DatabaseMigrations.kt",
      "expo/modules/vescapecore/database/SyncSchema.kt",
      "expo/modules/vescapecore/database/SyncActionLog.kt",
      "expo/modules/vescapecore/sync/SyncTables.kt",
      "expo/modules/vescapecore/sync/SyncJson.kt",
      "expo/modules/vescapecore/sync/SyncWire.kt",
      "expo/modules/vescapecore/sync/SyncBatchBuilder.kt",
      "expo/modules/vescapecore/sync/SyncPolicy.kt",
      "expo/modules/vescapecore/sync/SyncAccepted.kt",
      "expo/modules/vescapecore/sync/SyncEngine.kt",
      "expo/modules/vescapecore/sync/SyncStore.kt",
      "expo/modules/vescapecore/sync/SyncPullPage.kt",
      "expo/modules/vescapecore/sync/SyncPullApplier.kt",
      "expo/modules/vescapecore/database/DatabaseFileSwap.kt",
      "expo/modules/vescapecore/database/DatabaseBackupArchive.kt",
      "expo/modules/vescapecore/telemetry/PersistenceDefaults.kt",
      "expo/modules/vescapecore/telemetry/TelemetryBucketBuilder.kt",
      "expo/modules/vescapecore/telemetry/MetricSanitizer.kt",
      "expo/modules/vescapecore/telemetry/sanitizers/MetricSampleSanitizer.kt",
      "expo/modules/vescapecore/telemetry/sanitizers/LowSpeedAverageSpeedSanitizer.kt",
      "expo/modules/vescapecore/telemetry/sanitizers/FreeSpinMetricSanitizer.kt",
      "expo/modules/vescapecore/telemetry/RideHistoryRepository.kt",
      "expo/modules/vescapecore/telemetry/ProfileStatsRepository.kt",
      "expo/modules/vescapecore/telemetry/FavoriteSummaryBuilder.kt",
      "expo/modules/vescapecore/telemetry/TelemetryRangeSubtraction.kt",
      "expo/modules/vescapecore/telemetry/TelemetryMaintenancePersistence.kt",
      "expo/modules/vescapecore/telemetry/WeatherObservations.kt",
      "expo/modules/vescapecore/database/DatabaseReplacementFence.kt",
      "expo/modules/vescapecore/telemetry/MaintenanceJobs.kt",
      "expo/modules/vescapecore/telemetry/RideWeatherBackfill.kt",
      "expo/modules/vescapecore/weather/Weather.kt",
    ).forEach { relative ->
      val source = productionRoot.file(relative).asFile.readText()
      output.resolve(relative).apply { parentFile.mkdirs(); writeText(source) }
    }
  }
}

kotlin.sourceSets.main { kotlin.srcDir(generatedProduction) }
ksp { arg("room.schemaLocation", "$projectDir/../android/schemas") }
tasks.named("compileKotlin") { dependsOn(extractProductionPersistence) }
tasks.matching { it.name.startsWith("ksp") }.configureEach { dependsOn(extractProductionPersistence) }
dependencies {
  implementation("app.vescape:vescape-core-jvm")
  implementation("androidx.room:room-runtime:2.8.4")
  implementation("androidx.sqlite:sqlite-bundled:2.6.2")
  implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.10.2")
  implementation("org.json:json:20231013")
  ksp("androidx.room:room-compiler:2.8.4")
  testImplementation("junit:junit:4.13.2")
  testImplementation("androidx.room:room-testing:2.8.4")
}

tasks.withType<Test>().configureEach {
  outputs.upToDateWhen { false }
  outputs.cacheIf { false }
}

sourceSets.main { resources { srcDirs("../shared", "../../../shared/data"); include("alert-preset-definitions.json", "cell-presets.json", "refloat-field-overlay.json") } }
