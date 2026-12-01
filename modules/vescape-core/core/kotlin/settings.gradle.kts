pluginManagement {
  repositories { gradlePluginPortal(); google(); mavenCentral() }
  plugins { kotlin("jvm") version "2.1.20" }
}
dependencyResolutionManagement { repositories { google(); mavenCentral() } }
rootProject.name = "vescape-core-jvm"
