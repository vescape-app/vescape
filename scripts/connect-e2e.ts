import { printBridgeE2eHelp, readBridgeE2eArgs, withBridgeE2eApp } from './lib/bridgeE2e.ts'
import { CONNECT_CASES, listConnectCases } from './lib/connectCases.ts'
import { runBridgeCases, selectCases } from './lib/smokeCore.ts'

async function main(): Promise<void> {
  const args = readBridgeE2eArgs(Bun.argv.slice(2))
  if (args.help) {
    printBridgeE2eHelp(
      'scripts/connect-e2e.ts',
      'Connect lifecycle, Auto start, restore, notification, and map restart E2E suite.',
    )
    return
  }
  if (args.list) {
    for (const item of listConnectCases(args.platform)) {
      console.log(`${item.name.padEnd(24)} ${item.description}`)
    }
    return
  }

  const selected = selectCases(CONNECT_CASES, args.flows, args.platform)
  await withBridgeE2eApp(
    { platform: args.platform, device: args.device, label: 'connect' },
    async ({ serial, port }) => {
      const result = await runBridgeCases({
        label: 'e2e:connect',
        platform: args.platform,
        device: serial,
        metroPort: port,
        cases: selected,
      })
      if (result.failed > 0) {
        throw new Error(`Connect E2E failed (${result.failed}/${result.total})`)
      }
    },
  )
  console.log('Connect E2E passed.')
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
