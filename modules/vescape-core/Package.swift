// swift-tools-version: 5.9

import Foundation
import PackageDescription

let packageRoot = URL(fileURLWithPath: #filePath).deletingLastPathComponent()

let expoOwnedSources: Set<String> = [
  "VescapeCoreModule.swift",
  "connection/VescapeLaunchSubscriber.swift",
  "splash/LaunchSplash.swift",
  "splash/LaunchSplashView.swift",
  "telemetry/TelemetryRangePayload.swift",
]

let testSupportSources: Set<String> = [
  "replay/ConfigReplayHarness.swift",
  "accessory/AccessoryFixtures.swift",
  "integration/CoreIntegrationHarness.swift",
  "protocol/HubBoardLink.swift",
]

let bundledResources: Set<String> = [
  "cell-presets.json", "alert-preset-definitions.json", "refloat-field-overlay.json"
]

struct SourceTree {
  var library: [String] = []
  var tests: [String] = []
  var ignored: [String] = []
}

func scan(_ directory: URL, prefix: String, into tree: inout SourceTree) {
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
      scan(entry, prefix: relativePath + "/", into: &tree)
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
scan(packageRoot.appendingPathComponent("ios"), prefix: "", into: &tree)
var core = SourceTree()
scan(packageRoot.appendingPathComponent("core/swift"), prefix: "", into: &core)

let firmwareProtocolOnly = ProcessInfo.processInfo.environment["VESCAPE_FW_PROTOCOL_CASES"] != nil
let firmwareProtocolSources = tree.library.filter {
  ($0.hasPrefix("config/Refloat") && $0 != "config/RefloatConfigDecoder.swift") || $0.hasPrefix("config/Mcconf")
}
let librarySources = firmwareProtocolOnly ? firmwareProtocolSources : tree.library
let testSources = firmwareProtocolOnly
  ? tree.tests.filter { $0 == "protocol/FirmwareProtocolTests.swift" || $0 == "protocol/HubBoardLink.swift" }
  : tree.tests
let nonBundledFiles = tree.ignored + bundledResources.sorted()

let grdb = Target.Dependency.product(name: "GRDB", package: "GRDB.swift")
let libraryDependencies: [Target.Dependency] = firmwareProtocolOnly
  ? [.product(name: "GRDB", package: "GRDB.swift", condition: .when(platforms: [.iOS]))]
  : [grdb]
let persistenceHost = Target.executableTarget(
  name: "RecordingPersistenceHost",
  dependencies: ["VescapeCore", grdb],
  path: "persistence-macos",
  exclude: bundledResources.sorted(),
  plugins: ["SharedResourcesPlugin"]
)

let libraryProducts: [Product] = [
  .library(name: "VescapeCore", targets: ["VescapeCore"]),
  .library(name: "VescapeNative", targets: ["VescapeNative"]),
]
let products: [Product] = firmwareProtocolOnly
  ? libraryProducts
  : libraryProducts + [.executable(name: "RecordingPersistenceHost", targets: ["RecordingPersistenceHost"])]
let firmwareProtocolExcludedLibrary: [String] = tree.library.filter { !firmwareProtocolSources.contains($0) }
let libraryExclude: [String] = firmwareProtocolOnly
  ? nonBundledFiles + tree.tests + firmwareProtocolExcludedLibrary
  : nonBundledFiles + tree.tests
let firmwareProtocolExcludedTests: [String] = tree.tests.filter { !testSources.contains($0) }
let testExclude: [String] = firmwareProtocolOnly
  ? nonBundledFiles + tree.library + firmwareProtocolExcludedTests
  : []
let testDependencies: [Target.Dependency] = firmwareProtocolOnly
  ? ["VescapeNative", "VescapeCore"]
  : ["VescapeNative", "VescapeCore", grdb]
let packageTargets: [Target] = [
  .target(
    name: "VescapeCore",
    path: "core/swift",
    exclude: core.ignored + core.tests,
    sources: core.library
  ),
  .testTarget(
    name: "VescapeCoreTests",
    dependencies: ["VescapeCore"],
    path: "core/swift",
    exclude: core.ignored + core.library,
    sources: core.tests
  ),
  .target(
    name: "VescapeNative",
    dependencies: ["VescapeCore"] + libraryDependencies,
    path: "ios",
    exclude: libraryExclude,
    sources: librarySources,
    plugins: ["SharedResourcesPlugin"]
  ),
  .testTarget(
    name: "VescapeNativeTests",
    dependencies: testDependencies,
    path: "ios",
    exclude: testExclude,
    sources: testSources
  ),
  .plugin(name: "SharedResourcesPlugin", capability: .buildTool()),
]
let targets: [Target] = firmwareProtocolOnly ? packageTargets : packageTargets + [persistenceHost]

let package = Package(
  name: "VescapeCore",
  platforms: [.iOS(.v17), .macOS(.v13), .watchOS(.v10)],
  products: products,
  dependencies: [
    .package(url: "https://github.com/groue/GRDB.swift.git", .upToNextMajor(from: "6.29.3"))
  ],
  targets: targets
)
