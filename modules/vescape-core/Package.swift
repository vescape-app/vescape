// swift-tools-version: 5.9

import Foundation
import PackageDescription

let packageRoot = URL(fileURLWithPath: #filePath).deletingLastPathComponent()

let expoOwnedSources: Set<String> = [
  "VescapeBridgeSupport.swift",
  "VescapeCoreModule.swift",
  "VescapeConfigModule.swift",
  "VescapeHistoryModule.swift",
  "VescapeSettingsModule.swift",
  "VescapeSocialModule.swift",
  "VescapeSyncModule.swift",
  "VescapeAccessoriesModule.swift",
  "connection/VescapeLaunchSubscriber.swift",
  "splash/LaunchSplash.swift",
  "splash/LaunchSplashView.swift",
  "telemetry/TelemetryRangePayload.swift",
]

let testSupportSources: Set<String> = [
  "replay/ConfigReplayHarness.swift",
  "accessory/AccessoryFixtures.swift",
  "integration/CoreIntegrationHarness.swift",
  "connection/BoardConnectTestSupport.swift",
  "protocol/HubBoardLink.swift",
]

let nativeBundledResources: Set<String> = [
  "cell-presets.json", "alert-preset-definitions.json"
]

let coreBundledResources = Set(
  ((try? FileManager.default.contentsOfDirectory(
    atPath: packageRoot.appendingPathComponent("core/swift").path)) ?? [])
    .filter { $0.hasSuffix(".json") }
)

struct SourceTree {
  var library: [String] = []
  var tests: [String] = []
  var ignored: [String] = []
}

func scan(_ directory: URL, prefix: String, bundledResources: Set<String>, into tree: inout SourceTree) {
  let keys: [URLResourceKey] = [.isDirectoryKey, .isSymbolicLinkKey]
  let entries = (try? FileManager.default.contentsOfDirectory(
    at: directory,
    includingPropertiesForKeys: keys,
    options: [.skipsHiddenFiles]
  )) ?? []

  for entry in entries.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
    let relativePath = prefix + entry.lastPathComponent
    let values = try? entry.resourceValues(forKeys: Set(keys))

    if values?.isSymbolicLink == true {
      if !bundledResources.contains(relativePath) { tree.ignored.append(relativePath) }
      continue
    }

    if values?.isDirectory == true {
      scan(entry, prefix: relativePath + "/", bundledResources: bundledResources, into: &tree)
      continue
    }

    guard entry.pathExtension == "swift", !expoOwnedSources.contains(relativePath) else {
      if !bundledResources.contains(relativePath) { tree.ignored.append(relativePath) }
      continue
    }

    if entry.lastPathComponent.hasSuffix("Tests.swift") || testSupportSources.contains(relativePath) {
      tree.tests.append(relativePath)
    } else {
      tree.library.append(relativePath)
    }
  }
}

var tree = SourceTree()
scan(packageRoot.appendingPathComponent("ios"), prefix: "", bundledResources: nativeBundledResources, into: &tree)
var core = SourceTree()
scan(packageRoot.appendingPathComponent("core/swift"), prefix: "", bundledResources: coreBundledResources, into: &core)

let firmwareProtocolOnly = ProcessInfo.processInfo.environment["VESCAPE_FW_PROTOCOL_CASES"] != nil
let testSources = firmwareProtocolOnly
  ? tree.tests.filter { $0 == "protocol/FirmwareProtocolTests.swift" || $0 == "protocol/HubBoardLink.swift" }
  : tree.tests
let nonBundledNativeFiles = tree.ignored + nativeBundledResources.sorted()
let nonBundledCoreFiles = core.ignored + coreBundledResources.sorted()

let grdb = Target.Dependency.product(name: "GRDB", package: "GRDB.swift")
let persistenceHost = Target.executableTarget(
  name: "RecordingPersistenceHost",
  dependencies: ["VescapeCore", grdb],
  path: "persistence-macos",
  exclude: nativeBundledResources.sorted(),
  plugins: ["SharedResourcesPlugin"]
)

let products: [Product] = firmwareProtocolOnly
  ? [.library(name: "VescapeCore", targets: ["VescapeCore"])]
  : [
      .library(name: "VescapeCore", targets: ["VescapeCore"]),
      .library(name: "VescapeNative", targets: ["VescapeNative"]),
      .executable(name: "RecordingPersistenceHost", targets: ["RecordingPersistenceHost"]),
    ]

let firmwareProtocolExcludedTests: [String] = tree.tests.filter { !testSources.contains($0) }
let testExclude: [String] = firmwareProtocolOnly
  ? nonBundledNativeFiles + tree.library + firmwareProtocolExcludedTests
  : []
let coreTarget: Target = .target(
  name: "VescapeCore",
  path: "core/swift",
  exclude: nonBundledCoreFiles + core.tests,
  sources: core.library,
  plugins: ["SharedResourcesPlugin"]
)
let coreTestTarget: Target = .testTarget(
  name: "VescapeCoreTests",
  dependencies: ["VescapeCore"],
  path: "core/swift",
  exclude: nonBundledCoreFiles + core.library,
  sources: core.tests
)
let nativeTarget: Target = .target(
  name: "VescapeNative",
  dependencies: ["VescapeCore", grdb],
  path: "ios",
  exclude: nonBundledNativeFiles + tree.tests,
  sources: tree.library,
  plugins: ["SharedResourcesPlugin"]
)
let nativeTestTarget: Target = .testTarget(
  name: "VescapeNativeTests",
  dependencies: firmwareProtocolOnly ? ["VescapeCore"] : ["VescapeNative", "VescapeCore", grdb],
  path: "ios",
  exclude: testExclude,
  sources: testSources
)
let resourcesPlugin: Target = .plugin(name: "SharedResourcesPlugin", capability: .buildTool())

let targets: [Target] = firmwareProtocolOnly
  ? [coreTarget, coreTestTarget, nativeTestTarget, resourcesPlugin]
  : [coreTarget, coreTestTarget, nativeTarget, nativeTestTarget, persistenceHost, resourcesPlugin]

let package = Package(
  name: "VescapeCore",
  platforms: [.iOS(.v17), .macOS(.v13), .watchOS(.v10)],
  products: products,
  dependencies: [
    .package(url: "https://github.com/groue/GRDB.swift.git", .upToNextMajor(from: "6.29.3"))
  ],
  targets: targets
)
