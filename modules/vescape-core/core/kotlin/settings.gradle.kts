pluginManagement {
  repositories { gradlePluginPortal(); google(); mavenCentral() }
  plugins {
    kotlin("jvm") version "2.1.20"
    id("com.android.lint") version "8.12.0"
  }
}
dependencyResolutionManagement { repositories { google(); mavenCentral() } }
rootProject.name = "vescape-core-jvm"
