import { printBridgeE2eHelp, readBridgeE2eArgs, withBridgeE2eApp } from './lib/bridgeE2e.ts'
import { CASES, runSmokeCore, selectSmokeCoreCases } from './smoke-core.ts'

async function main(): Promise<void> {
  const args = readBridgeE2eArgs(Bun.argv.slice(2))
  if (args.help) {
    printBridgeE2eHelp(
      'scripts/core-e2e.ts',
      'Fast in-app Virtual Hub + native bridge E2E suite (no Maestro).',
    )
    return
  }
  if (args.list) {
    for (const item of CASES) {
      console.log(`${item.name.padEnd(22)} ${item.description}`)
    }
    return
  }

  const selected = selectSmokeCoreCases(args.flows)
  await withBridgeE2eApp(
    { platform: args.platform, device: args.device, label: 'core' },
    async ({ serial, port }) => {
      const result = await runSmokeCore({
        label: 'e2e:core',
        platform: args.platform,
        device: serial,
        metroPort: port,
        cases: selected,
        parkOnAbout: args.platform === 'android',
      })
      if (result.failed > 0) {
        throw new Error(`Core E2E failed (${result.failed}/${result.total})`)
      }
    },
  )
  console.log('Core E2E passed.')
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
