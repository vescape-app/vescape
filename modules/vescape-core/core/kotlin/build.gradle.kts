import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins { kotlin("jvm") }

group = "app.vescape"

java {
  sourceCompatibility = JavaVersion.VERSION_17
  targetCompatibility = JavaVersion.VERSION_17
}

kotlin { compilerOptions { jvmTarget.set(JvmTarget.JVM_17) } }

dependencies {
  testImplementation("junit:junit:4.13.2")
  testImplementation("org.json:json:20231013")
}

tasks.test {
  inputs.property("coreIntegrationCases", providers.environmentVariable("VESCAPE_CORE_INTEGRATION_CASES").orElse(""))
}
