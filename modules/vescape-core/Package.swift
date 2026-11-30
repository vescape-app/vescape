// swift-tools-version: 5.9

import Foundation
import PackageDescription

let iosRoot = URL(fileURLWithPath: #filePath)
  .deletingLastPathComponent()
  .appendingPathComponent("ios")

let expoOwnedSources: Set<String> = [
  "VescapeCoreModule.swift",
  "connection/VescapeLaunchSubscriber.swift",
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
scan(iosRoot, prefix: "", into: &tree)

let firmwareProtocolOnly = ProcessInfo.processInfo.environment["VESCAPE_FW_PROTOCOL_CASES"] != nil
let firmwareProtocolSources = tree.library.filter {
  ($0.hasPrefix("config/Refloat") && $0 != "config/RefloatConfigDecoder.swift") ||
    $0.hasPrefix("config/Mcconf") || $0 == "protocol/VescNumeric.swift" || $0 == "protocol/VescProtocol.swift"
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
  dependencies: [grdb],
  path: "persistence-macos",
  exclude: bundledResources.sorted(),
  plugins: ["SharedResourcesPlugin"]
)

let products: [Product] = firmwareProtocolOnly
  ? [.library(name: "VescapeCore", targets: ["VescapeCore"])]
  : [
    .library(name: "VescapeCore", targets: ["VescapeCore"]),
    .executable(name: "RecordingPersistenceHost", targets: ["RecordingPersistenceHost"]),
  ]
let firmwareProtocolExcludedLibrary: [String] = tree.library.filter { !firmwareProtocolSources.contains($0) }
let libraryExclude: [String] = firmwareProtocolOnly
  ? nonBundledFiles + tree.tests + firmwareProtocolExcludedLibrary
  : nonBundledFiles + tree.tests
let firmwareProtocolExcludedTests: [String] = tree.tests.filter { !testSources.contains($0) }
let testExclude: [String] = firmwareProtocolOnly
  ? nonBundledFiles + tree.library + firmwareProtocolExcludedTests
  : []
let testDependencies: [Target.Dependency] = firmwareProtocolOnly ? ["VescapeCore"] : ["VescapeCore", grdb]
let coreTargets: [Target] = [
  .target(
    name: "VescapeCore",
    dependencies: libraryDependencies,
    path: "ios",
    exclude: libraryExclude,
    sources: librarySources,
    plugins: ["SharedResourcesPlugin"]
  ),
  .testTarget(
    name: "VescapeCoreTests",
    dependencies: testDependencies,
    path: "ios",
    exclude: testExclude,
    sources: testSources
  ),
  .plugin(name: "SharedResourcesPlugin", capability: .buildTool()),
]
let targets: [Target] = firmwareProtocolOnly ? coreTargets : coreTargets + [persistenceHost]

let package = Package(
  name: "VescapeCore",
  platforms: [.iOS(.v17), .macOS(.v13)],
  products: products,
  dependencies: [
    .package(url: "https://github.com/groue/GRDB.swift.git", .upToNextMajor(from: "6.29.3"))
  ],
  targets: targets
)
