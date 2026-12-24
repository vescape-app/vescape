import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
  kotlin("jvm")
  id("com.android.lint")
}

group = "app.vescape"

java {
  sourceCompatibility = JavaVersion.VERSION_17
  targetCompatibility = JavaVersion.VERSION_17
}

kotlin { compilerOptions { jvmTarget.set(JvmTarget.JVM_17) } }

dependencies {
  implementation("androidx.annotation:annotation:1.9.1")
  compileOnly("org.json:json:20231013")
  testImplementation("junit:junit:4.13.2")
  testImplementation("org.json:json:20231013")
}

sourceSets.main {
  resources {
    srcDirs("../../shared", "../../../../shared/data")
    include("refloat-field-overlay.json", "cell-presets.json")
  }
}

lint {
  checkOnly += "WrongThread"
  abortOnError = true
}

tasks.test {
  inputs.dir("../../shared").withPathSensitivity(PathSensitivity.RELATIVE)
  inputs.property("coreIntegrationCases", providers.environmentVariable("VESCAPE_CORE_INTEGRATION_CASES").orElse(""))
  inputs.property("telemetryChunkGoldenOut", providers.environmentVariable("VESCAPE_CHUNK_GOLDEN_OUT").orElse(""))
  inputs.property("trackChunkGoldenOut", providers.environmentVariable("VESCAPE_TRACK_CHUNK_GOLDEN_OUT").orElse(""))
}
