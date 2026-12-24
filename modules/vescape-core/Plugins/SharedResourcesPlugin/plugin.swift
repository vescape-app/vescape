import Foundation
import PackagePlugin

@main
struct SharedResourcesPlugin: BuildToolPlugin {
  func createBuildCommands(context: PluginContext, target: Target) throws -> [Command] {
    let directory: Path
    let names: [String]
    if target.name == "VescapeCore" {
      directory = context.package.directory.appending("core").appending("swift")
      names = try FileManager.default.contentsOfDirectory(atPath: directory.string)
        .filter { $0.hasSuffix(".json") }
        .sorted()
    } else {
      directory = context.package.directory.appending("ios")
      names = ["alert-preset-definitions.json", "cell-presets.json"]
    }
    return names.map { name in
      let link = directory.appending(name)
      let source = Path(URL(fileURLWithPath: link.string).resolvingSymlinksInPath().path)
      let output = context.pluginWorkDirectory.appending(name)
      return .buildCommand(
        displayName: "Bundle shared \(name)",
        executable: Path("/bin/cp"),
        arguments: [source.string, output.string],
        inputFiles: [source],
        outputFiles: [output]
      )
    }
  }
}
