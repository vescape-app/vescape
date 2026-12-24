import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'fs'
import { basename, join } from 'path'
import { METRO_URL, watchRideUrl } from './lib/devLinks.ts'

const ROOT = join(import.meta.dir, '..')
const command = Bun.argv[2]

function fail(message: string): never {
  console.error(`watchos: ${message}`)
  process.exit(1)
}

function run(args: string[], capture = false): string {
  const result = Bun.spawnSync(args, {
    cwd: ROOT,
    stdout: capture ? 'pipe' : 'inherit',
    stderr: 'inherit',
  })
  if (!result.success) fail(`${args[0]} failed (${result.exitCode ?? result.signalCode})`)
  return capture ? new TextDecoder().decode(result.stdout) : ''
}

if (command !== 'build' && command !== 'replay' && command !== 'ride') {
  fail('Use watchos:build, watchos:replay or watchos:ride')
}

const ios = join(ROOT, 'ios')
if (!existsSync(ios)) fail('Generate the iOS project first with bun run native:sync ios')
const workspaces = readdirSync(ios).filter((name) => name.endsWith('.xcworkspace'))
if (workspaces.length !== 1) {
  fail('Expected exactly one Xcode workspace in ios/, run bun run native:sync ios')
}

interface Simulator {
  udid: string
  state: string
  name: string
}

let deviceId = ''
let phoneId = ''
if (command === 'ride') {
  const { pairs } = JSON.parse(run(['xcrun', 'simctl', 'list', 'pairs', '--json'], true)) as {
    pairs: Record<string, { watch: Simulator; phone: Simulator; state: string }>
  }
  const booted = Object.values(pairs)
    .filter((pair) => pair.state === '(active, connected)')
    .filter((pair) => pair.watch.state === 'Booted' && pair.phone.state === 'Booted')
    .filter((pair) => !process.env.WATCHOS_UDID || pair.watch.udid === process.env.WATCHOS_UDID)
  if (booted.length !== 1) {
    fail(
      'Boot one connected phone + watch pair (`xcrun simctl list pairs`), or select its watch with WATCHOS_UDID=<uuid>',
    )
  }
  deviceId = booted[0]!.watch.udid
  phoneId = booted[0]!.phone.udid
} else if (command === 'replay') {
  const { devices } = JSON.parse(
    run(['xcrun', 'simctl', 'list', 'devices', 'available', '--json'], true),
  ) as {
    devices: Record<string, Simulator[]>
  }
  const watches = Object.entries(devices)
    .filter(([runtime]) => runtime.includes('watchOS'))
    .flatMap(([, entries]) => entries)
    .filter((device) => device.state === 'Booted')
    .filter((device) => !process.env.WATCHOS_UDID || device.udid === process.env.WATCHOS_UDID)
  if (watches.length !== 1) {
    fail('Boot one watch simulator, or select a booted watch with WATCHOS_UDID=<uuid>')
  }
  deviceId = watches[0]!.udid
}

const workspace = join(ios, workspaces[0]!)
const args = [
  '-workspace',
  workspace,
  '-scheme',
  writeWatchScheme(workspace),
  '-configuration',
  'Debug',
  '-destination',
  'generic/platform=watchOS Simulator',
  `ARCHS=${process.arch === 'arm64' ? 'arm64' : 'x86_64'}`,
]
run(['xcodebuild', 'build', ...args])

const settings = JSON.parse(run(['xcodebuild', ...args, '-showBuildSettings', '-json'], true)) as {
  target: string
  buildSettings: Record<string, string>
}[]
const build = settings.find((entry) => entry.target === 'VescapeWatch')?.buildSettings
if (!build?.TARGET_BUILD_DIR || !build.FULL_PRODUCT_NAME || !build.PRODUCT_BUNDLE_IDENTIFIER) {
  fail('Missing watch app paths in Xcode build settings')
}
const app = join(build.TARGET_BUILD_DIR, build.FULL_PRODUCT_NAME)
verifyCoreResources(app)

if (command === 'replay' || command === 'ride') {
  run(['xcrun', 'simctl', 'install', deviceId, app])
  if (command === 'ride') {
    run([
      'xcrun',
      'simctl',
      'launch',
      '--terminate-running-process',
      deviceId,
      build.PRODUCT_BUNDLE_IDENTIFIER,
    ])
    startPhoneRide(build.PRODUCT_BUNDLE_IDENTIFIER.replace(/\.watchkitapp$/, ''))
    process.exit(0)
  }
  run([
    'xcrun',
    'simctl',
    'launch',
    '--terminate-running-process',
    deviceId,
    build.PRODUCT_BUNDLE_IDENTIFIER,
    '--replay',
    join(ROOT, 'watch/wearos/src/main/assets/watch-ride.jsonl'),
    ...['--group', '--wander', '--no-navigation', '--no-telemetry-trail', '--route-loading'].filter(
      (flag) => Bun.argv.includes(flag),
    ),
  ])
}

function writeWatchScheme(workspacePath: string): string {
  const name = 'VescapeWatchOnly'
  const project = `${basename(workspacePath, '.xcworkspace')}.xcodeproj`
  const { objects } = JSON.parse(
    run(['plutil', '-convert', 'json', '-o', '-', join(ios, project, 'project.pbxproj')], true),
  ) as { objects: Record<string, { isa: string; name?: string }> }
  const target = Object.entries(objects).find(
    ([, object]) => object.isa === 'PBXNativeTarget' && object.name === 'VescapeWatch',
  )
  if (!target) fail(`No VescapeWatch target in ${project}, run bun run native:sync ios`)

  const schemes = join(workspacePath, 'xcshareddata', 'xcschemes')
  mkdirSync(schemes, { recursive: true })
  writeFileSync(
    join(schemes, `${name}.xcscheme`),
    `<?xml version="1.0" encoding="UTF-8"?>
<Scheme version="1.7">
  <BuildAction parallelizeBuildables="YES" buildImplicitDependencies="YES">
    <BuildActionEntries>
      <BuildActionEntry buildForRunning="YES">
        <BuildableReference
          BuildableIdentifier="primary"
          BlueprintIdentifier="${target[0]}"
          BuildableName="VescapeWatch.app"
          BlueprintName="VescapeWatch"
          ReferencedContainer="container:${project}" />
      </BuildActionEntry>
    </BuildActionEntries>
  </BuildAction>
</Scheme>
`,
  )
  return name
}

function verifyCoreResources(appPath: string) {
  const core = join(ROOT, 'modules/vescape-core/core/swift')
  const bundle = join(appPath, 'VescapeCoreResources.bundle')
  const names = readdirSync(core).filter((name) => name.endsWith('.json'))
  if (names.length === 0) fail(`No VescapeCore resources found in ${core}`)
  for (const name of names) {
    const embedded = join(bundle, name)
    if (!existsSync(embedded)) fail(`${name} is missing from ${bundle}`)
    if (!readFileSync(embedded).equals(readFileSync(join(core, name)))) {
      fail(`${embedded} does not match the source resource`)
    }
  }
  console.log(`watchos: VescapeCoreResources has ${names.join(', ')}`)
}

function startPhoneRide(bundleId: string) {
  const installed = Bun.spawnSync(['xcrun', 'simctl', 'get_app_container', phoneId, bundleId])
  if (!installed.success) {
    fail(`${bundleId} missing on the phone simulator, run \`bun run ios\` once`)
  }

  run([
    'xcrun',
    'simctl',
    'launch',
    '--terminate-running-process',
    phoneId,
    bundleId,
    '--initialUrl',
    METRO_URL,
  ])
  run(['xcrun', 'simctl', 'openurl', phoneId, watchRideUrl(bundleId)])
  console.log('watchos: ride link sent, if the phone asks "Open in …?", tap Open')
  console.log(
    `watchos: the route reaches the wrist once Directions answers, \`xcrun simctl io ${deviceId} screenshot watch.png\``,
  )
}
