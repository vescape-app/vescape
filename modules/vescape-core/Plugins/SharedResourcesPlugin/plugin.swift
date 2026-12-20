import Foundation
import PackagePlugin

@main
struct SharedResourcesPlugin: BuildToolPlugin {
  func createBuildCommands(context: PluginContext, target: Target) throws -> [Command] {
    if target.name == "VescapeCore" {
      let source = context.package.directory.appending("shared").appending("refloat-field-overlay.json")
      let output = context.pluginWorkDirectory.appending("refloat-field-overlay.json")
      return [
        .buildCommand(
          displayName: "Bundle shared refloat-field-overlay.json",
          executable: Path("/bin/cp"),
          arguments: [source.string, output.string],
          inputFiles: [source],
          outputFiles: [output]
        )
      ]
    }
    return ["alert-preset-definitions.json", "cell-presets.json"].map { name in
      let link = context.package.directory.appending("ios").appending(name)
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
