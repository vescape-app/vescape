import { existsSync } from 'fs'
import { resolve } from 'path'
import { CONNECT_CASES, listConnectCases } from './lib/connectCases.ts'
import { e2eDevices } from './lib/e2eDevices.ts'
import { listSuiteFlows, resolvePhoneFlow } from './lib/e2eFlows.ts'
import { acquireE2eLock } from './lib/e2eLock.ts'
import { hostOnlySessionIO, withE2eSession } from './lib/e2eSession.ts'
import {
  iosWorkflowCommand,
  readE2eArgs,
  runWorkflowPlan,
  workflowCommand,
  workflowPlan,
  WORKFLOWS,
} from './lib/e2eWorkflows.ts'
import { maestroCommand, MAESTRO_VERSION } from './lib/maestro.ts'
import { select } from './lib/select.ts'
import { selectCases } from './lib/smokeCore.ts'
import { checkSyncServerCheckout, syncE2eServerRoot } from './lib/syncE2e.ts'
import { CASES as CORE_CASES, selectSmokeCoreCases } from './smoke-core.ts'

async function ensureMaestro() {
  try {
    await maestroCommand()
  } catch (error) {
    if (!process.stdin.isTTY) throw error
    console.error(error instanceof Error ? error.message : String(error))
    const install = await select('Maestro setup', [
      { label: `Install pinned Maestro ${MAESTRO_VERSION}`, value: true },
      { label: 'Cancel', value: false },
    ])
    if (!install) throw error
    await withE2eSession((session) => session.run(['bun', 'run', 'maestro:setup']))
    await maestroCommand()
  }
}

async function main() {
  const args = readE2eArgs(Bun.argv.slice(2))
  if (args.help || args.list) {
    if (args.list && !args.help && args.suite === 'core') {
      for (const item of CORE_CASES) {
        console.log(`${item.name.padEnd(22)} ${item.description}`)
      }
      return
    }
    if (args.list && !args.help && args.suite === 'connect') {
      for (const item of listConnectCases(args.platform)) {
        console.log(`${item.name.padEnd(24)} ${item.description}`)
      }
      return
    }
    if (
      args.list &&
      !args.help &&
      (args.suite === 'smoke' || args.suite === 'phone' || args.suite === 'ui')
    ) {
      for (const flow of listSuiteFlows(args.suite)) console.log(flow)
      return
    }
    console.log(`bun run e2e [--platform android|ios] [--suite all|core|smoke|phone|ui|connect|watch|public-ride|sync] [--device <phone name|serial>] [--watch <Wear AVD>] [--flow <name>]

Android runs all suites by default. In a terminal, press Enter for all or choose one suite.
iOS supports the core, phone, and connect suites on a simulator (phone by default, all three with --all).
--flow selects one core, phone, ui, smoke, or connect case/flow.
--list lists suites, or cases/flows when paired with --suite core|smoke|phone|ui|connect.
--all bypasses the workflow menu. Explicit --suite also bypasses it.
Devices are selected before builds. Watch suites need paired Google Play phone/Wear emulators.
Public Ride E2E needs ../vescape-server with dependencies, or PUBLIC_RIDE_SERVER_DIR.
Cloud Sync E2E needs ../vescape-server or SYNC_E2E_SERVER_DIR, local
Postgres (SYNC_E2E_DATABASE_URL, default postgres://localhost:5432/vescape_sync_e2e) and an emulator.
`)
    for (const workflow of WORKFLOWS)
      console.log(`  ${workflow.id}: ${workflow.label}, ${workflow.hint}`)
    return
  }
  if (args.platform === 'ios' && args.suite === null) args.suite = 'phone'
  let suite =
    args.suite ??
    (process.stdin.isTTY
      ? await select('E2E workflows', [
          {
            label: 'All tests',
            value: 'all' as const,
            hint: 'core → smoke → phone → ui → connect → watch telemetry → Public Ride → Cloud Sync',
          },
          ...WORKFLOWS.map((workflow) => ({
            label: workflow.label,
            value: workflow.id,
            hint: workflow.hint,
          })),
        ])
      : 'all')
  if (args.flow) {
    args.flow = args.flow.replace(/\.yaml$/, '')
    if (suite === 'core') {
      selectSmokeCoreCases([args.flow])
    } else if (suite === 'smoke') {
      const flows = listSuiteFlows('smoke')
      if (!flows.includes(args.flow))
        throw new Error(`Unknown smoke flow "${args.flow}". Available: ${flows.join(', ')}`)
    } else if (suite === 'connect') {
      selectCases(CONNECT_CASES, [args.flow], args.platform)
    } else if (suite === 'phone' || suite === 'ui') {
      const explicitSuite = Bun.argv.includes('--suite')
      suite = resolvePhoneFlow(args.flow, suite, explicitSuite).suite
    }
  }
  const plan = workflowPlan(suite, args.platform)
  const release = acquireE2eLock()
  try {
    if (plan.some((item) => item !== 'watch' && item !== 'core' && item !== 'connect'))
      await ensureMaestro()
    if (args.platform === 'ios') {
      if (args.watch) throw new Error('iOS E2E does not support --watch')
      const results: string[] = []
      try {
        await withE2eSession(
          (session) =>
            runWorkflowPlan(
              plan,
              async (workflow) => {
                console.log(`\n=== ${WORKFLOWS.find((item) => item.id === workflow)!.label} ===`)
                await session.run(
                  iosWorkflowCommand(
                    workflow as 'core' | 'phone' | 'connect',
                    args.device,
                    args.flow,
                  ),
                  90 * 60_000,
                )
              },
              (workflow, status) => results.push(`${workflow}: ${status}`),
              session.abort.signal,
            ),
          { ...process.env, EXPO_PUBLIC_VESCAPE_APP_VARIANT: 'development' },
          hostOnlySessionIO,
        )
      } finally {
        if (plan.length > 1) console.log(`\nE2E results\n${results.join('\n')}`)
      }
      return
    }
    if (plan.includes('public-ride')) {
      const server = resolve(
        process.env.PUBLIC_RIDE_SERVER_DIR ?? resolve(import.meta.dir, '../../vescape-server'),
      )
      if (!existsSync(resolve(server, 'node_modules')) || !existsSync(resolve(server, 'src')))
        throw new Error(
          `Public Ride E2E requires a vescape-server checkout with dependencies at ${server}. Set PUBLIC_RIDE_SERVER_DIR or choose another --suite.`,
        )
    }
    if (plan.includes('sync')) checkSyncServerCheckout(syncE2eServerRoot())
    const devices = await e2eDevices(
      plan.includes('watch') || plan.includes('public-ride'),
      args.device,
      args.watch,
    )
    console.log(
      `\nE2E · ${devices.phone.name}${devices.watch ? ` + ${devices.watch.name}` : ''}\nWorkflows: ${plan.join(' → ')}\nThe selected app's data will be reset by the suites.`,
    )
    const results: string[] = []
    try {
      await withE2eSession(async (session) => {
        if (devices.watch) session.env.WEAR_AVD = devices.watch.name
        await runWorkflowPlan(
          plan,
          async (workflow) => {
            console.log(`\n=== ${WORKFLOWS.find((item) => item.id === workflow)!.label} ===`)
            await session.run(workflowCommand(workflow, devices.phone, args.flow), 90 * 60_000)
          },
          (workflow, status) => results.push(`${workflow}: ${status}`),
          session.abort.signal,
        )
      })
    } finally {
      console.log(`\nE2E results\n${results.join('\n')}`)
    }
  } finally {
    release()
  }
}

if (import.meta.main)
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
