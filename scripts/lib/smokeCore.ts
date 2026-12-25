import { applicationId } from '../../src/config/appVariant.ts'
import type { VirtualBoard } from '../virtual-board/board.ts'
import { startTestHub } from '../virtual-board/native-tests.ts'
import { MetroInspector } from './metroInspector.ts'
import { AndroidSmokeDevice, IosSmokeDevice, type SmokeDevice } from './smokeDevice.ts'

export type Platform = 'android' | 'ios'

export interface LiveBoardState {
  phase: string
  error: string | null
  connectedBoardId: string | null
  linkIntegrity: string | null
  connectionSeq: number
  lastTelemetryAt: number | null
  recentTelemetry?: { speed?: number }[]
}

interface LiveState {
  board: LiveBoardState
}

export interface SmokeContext {
  platform: Platform
  inspector: MetroInspector
  device: SmokeDevice
  relaunch: () => Promise<void>
  boardA: VirtualBoard
  boardB: VirtualBoard
  boardAId: string
  boardBId: string
  createdBoardIds: Set<string>
  createdAlertRules: { boardId: string; id: string }[]
}

export interface SmokeCase {
  name: string
  platform?: Platform
  description: string
  run: (ctx: SmokeContext) => Promise<string>
}

export interface RunBridgeCasesOptions {
  label: string
  platform: Platform
  device: string | null
  metroPort: number
  cases: SmokeCase[]
  parkOnAbout?: boolean
}

export interface BridgeRunResult {
  passed: number
  failed: number
  total: number
}

const APP_MOUNTED_EXPRESSION =
  'globalThis.expo?.modules?.VescapeCore?.listenerCount("onLiveState") > 0'
const APP_MOUNT_TIMEOUT_MS = 120_000
const RESPONSIVE_QUIET_MS = 3_000
const RESPONSIVE_MAX_PROBE_MS = 500
const RESPONSIVE_TIMEOUT_MS = 45_000

export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

export function selectCases(
  cases: readonly SmokeCase[],
  requested: readonly string[],
  platform: Platform,
): SmokeCase[] {
  if (requested.length === 0) {
    return cases.filter((item) => !item.platform || item.platform === platform)
  }
  return requested.map((name) => {
    const match = cases.find((item) => item.name === name)
    if (!match) {
      throw new Error(
        `Unknown case "${name}". Available: ${cases.map((item) => item.name).join(', ')}`,
      )
    }
    if (match.platform && match.platform !== platform) {
      throw new Error(`Case "${name}" runs on ${match.platform} only`)
    }
    return match
  })
}

export async function waitFor<T>(
  check: () => Promise<T | null | undefined | false>,
  timeoutMs: number,
  intervalMs = 150,
): Promise<T | null> {
  const deadline = Date.now() + timeoutMs
  while (true) {
    const value = await check()
    if (value) return value
    if (Date.now() >= deadline) return null
    await Bun.sleep(intervalMs)
  }
}

export async function getLiveState(inspector: MetroInspector): Promise<LiveState> {
  return inspector.eval<LiveState>(
    `return await globalThis.expo.modules.VescapeCore.getLiveState()`,
  )
}

export async function waitForPhase(
  inspector: MetroInspector,
  predicate: (board: LiveBoardState) => boolean,
  timeoutMs = 15_000,
): Promise<LiveBoardState> {
  const deadline = Date.now() + timeoutMs
  let last = (await getLiveState(inspector)).board
  while (Date.now() < deadline) {
    if (predicate(last)) return last
    await Bun.sleep(200)
    last = (await getLiveState(inspector)).board
  }
  return last
}

export async function expectManualDisconnect(
  ctx: SmokeContext,
  expected: string | null,
  why: string,
): Promise<void> {
  const deadline = Date.now() + 5_000
  let actual = await ctx.device.manualDisconnectBoardId()
  while (actual !== expected && Date.now() < deadline) {
    await Bun.sleep(250)
    actual = await ctx.device.manualDisconnectBoardId()
  }
  assert(actual === expected, `${why}: stored manual disconnect is ${actual}, expected ${expected}`)
}

const TELEMETRY_FLOW_ADVANCES = 4
const TELEMETRY_FLOW_SPAN_MS = 3_000
const TELEMETRY_FLOW_MAX_GAP_MS = 2_000

async function waitForTelemetryFlow(
  inspector: MetroInspector,
  boardId: string,
  timeoutMs = 60_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let previous: number | null = null
  let advances: number[] = []
  const samples: string[] = []
  while (Date.now() < deadline) {
    const { board } = await getLiveState(inspector)
    const own = board.connectedBoardId === boardId
    samples.push(`${board.phase}/${own ? 'own' : board.connectedBoardId}/${board.lastTelemetryAt}`)
    const at = own ? board.lastTelemetryAt : null
    const now = Date.now()
    if (at != null && previous != null && at > previous) {
      const last = advances.at(-1)
      advances = last != null && now - last > TELEMETRY_FLOW_MAX_GAP_MS ? [now] : [...advances, now]
    } else if (advances.length > 0 && now - advances.at(-1)! > TELEMETRY_FLOW_MAX_GAP_MS) {
      advances = []
    }
    if (
      advances.length >= TELEMETRY_FLOW_ADVANCES &&
      advances.at(-1)! - advances[0]! >= TELEMETRY_FLOW_SPAN_MS
    )
      return
    previous = at
    await Bun.sleep(250)
  }
  throw new Error(
    `No steady telemetry from ${boardId} within ${timeoutMs} ms; last samples ${samples.slice(-12).join(' ')}`,
  )
}

export async function ensureConnected(
  inspector: MetroInspector,
  boardId: string,
  options: { timeoutMs?: number; steady?: boolean } = {},
): Promise<LiveBoardState> {
  const { timeoutMs = 15_000, steady = false } = options
  let board = (await getLiveState(inspector)).board
  if (board.phase !== 'connected' || board.connectedBoardId !== boardId) {
    await inspector.eval(
      `await globalThis.expo.modules.VescapeCore.selectBoard(${JSON.stringify(boardId)}); return true;`,
      20_000,
    )
    board = await waitForPhase(
      inspector,
      (state) => state.phase === 'connected' && state.connectedBoardId === boardId,
      timeoutMs,
    )
  }
  assert(
    board.phase === 'connected' && board.connectedBoardId === boardId,
    `Expected connected to ${boardId}, got phase=${board.phase} board=${board.connectedBoardId} error=${board.error}`,
  )
  if (steady) await waitForTelemetryFlow(inspector, boardId)
  return board
}

async function connectInspector(metroPort: number, device: SmokeDevice): Promise<MetroInspector> {
  return MetroInspector.connect(
    metroPort,
    applicationId,
    APP_MOUNTED_EXPRESSION,
    APP_MOUNT_TIMEOUT_MS,
    await device.metroName(),
  )
}

async function startupStep<T>(label: string, name: string, run: () => Promise<T>): Promise<T> {
  const startedAt = Date.now()
  const elapsed = () => `${((Date.now() - startedAt) / 1000).toFixed(1)} s`
  try {
    const result = await run()
    console.log(`startup: ${name} ${elapsed()}`)
    return result
  } catch (error) {
    throw new Error(
      `${label} startup failed at "${name}" after ${elapsed()}; no case ran: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
}

async function settleApp(inspector: MetroInspector): Promise<void> {
  const { responsive, slowestProbeMs } = await inspector.waitUntilResponsive(
    RESPONSIVE_QUIET_MS,
    RESPONSIVE_MAX_PROBE_MS,
    RESPONSIVE_TIMEOUT_MS,
  )
  const detail = `slowest JS probe ${slowestProbeMs} ms`
  if (responsive) console.log(`App JS is responsive, ${detail}`)
  else console.warn(`App JS stayed busy for ${RESPONSIVE_TIMEOUT_MS} ms, continuing; ${detail}`)
}

class BoardLinkTrace {
  private readonly key: string

  constructor(
    private readonly inspector: MetroInspector,
    probeId: string,
  ) {
    this.key = JSON.stringify(`__smokeProbe_${probeId}`)
  }

  async start(): Promise<void> {
    await this.inspector.eval(
      `
      const steps = [];
      const subscription = globalThis.expo.modules.VescapeCore.addListener("onBoardProbeProgress", (event) => {
        steps.push(event.step + "@" + event.elapsedMs + "ms");
      });
      globalThis[${this.key}] = { steps, subscription };
      return true;
      `,
      5_000,
    )
  }

  async steps(): Promise<string[]> {
    return this.inspector
      .eval<string[]>(`return globalThis[${this.key}]?.steps ?? [];`, 5_000)
      .catch((error: unknown) => {
        console.warn(`Board Link trace read failed:`, error)
        return []
      })
  }

  async stop(): Promise<void> {
    await this.inspector
      .eval(
        `globalThis[${this.key}]?.subscription.remove(); delete globalThis[${this.key}]; return true;`,
        5_000,
      )
      .catch((error: unknown) => {
        console.warn(`Board Link trace cleanup failed:`, error)
      })
  }
}

async function linkBoard(
  ctx: SmokeContext,
  bleId: string,
  boardId: string,
  name: string,
): Promise<void> {
  ctx.createdBoardIds.add(boardId)
  for (let attempt = 1; ; attempt++) {
    const probeId = `smoke-probe-${Date.now()}-${attempt}`
    const trace = new BoardLinkTrace(ctx.inspector, probeId)
    let stage = 'probe'
    const startedAt = Date.now()
    try {
      await trace.start()
      const candidate = await ctx.inspector.eval<unknown>(
        `
        const probe = await globalThis.expo.modules.VescapeCore.probeBoardLink(${JSON.stringify(bleId)}, ${JSON.stringify(probeId)});
        const candidate = probe?.candidates?.[0];
        if (!candidate) throw new Error("No probe candidate for " + ${JSON.stringify(bleId)} + " (" + probe?.outcome + ")");
        return candidate;
        `,
        40_000,
      )
      const probedAt = Date.now()
      stage = 'finalize'
      const link = await ctx.inspector.eval<unknown>(
        `
        const finalized = await globalThis.expo.modules.VescapeCore.finalizeBoardLink(${JSON.stringify(probeId)}, ${JSON.stringify(boardId)}, ${JSON.stringify(bleId)}, ${JSON.stringify(candidate)});
        return finalized.link ?? finalized;
        `,
        60_000,
      )
      console.log(
        `Board Link of ${bleId}: probe ${(probedAt - startedAt) / 1000} s, finalize ${(Date.now() - probedAt) / 1000} s`,
      )
      stage = 'save'
      await ctx.inspector.eval(
        `
        const now = Date.now();
        await globalThis.expo.modules.VescapeSettings.upsertBoard({
          id: ${JSON.stringify(boardId)},
          name: ${JSON.stringify(name)},
          createdAt: now,
          updatedAt: now,
          link: ${JSON.stringify(link)},
        });
        return true;
        `,
        10_000,
      )
      await trace.stop()
      return
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const steps = await trace.steps()
      console.warn(
        `Board Link of ${bleId} failed at ${stage} (attempt ${attempt}, probe steps: ${steps.join(' → ') || 'none'}): ${message}`,
      )
      if (stage !== 'save')
        await ctx.inspector
          .eval(
            `globalThis.expo.modules.VescapeCore.cancelBoardProbe(${JSON.stringify(probeId)}); return true;`,
            5_000,
          )
          .catch((cancelError: unknown) => {
            console.warn(`Board Probe ${probeId} cancel failed:`, cancelError)
          })
      await trace.stop()
      const transient =
        message.includes('PROBE_CONFIG_IDENTITY_MISSING') ||
        message.includes('Refloat Tune Compatibility is required') ||
        message.includes('No probe candidate')
      if (!transient || attempt === 3) throw error
      await Bun.sleep(1_500)
    }
  }
}

async function failureDiagnostics(ctx: SmokeContext, sinceMs: number): Promise<string> {
  const lines: string[] = []
  for (const board of [ctx.boardA, ctx.boardB]) {
    const { link, counts, faults } = board.status()
    const commands = new Map<string, number>()
    for (const { direction, command } of board.trafficSince(sinceMs)) {
      const key = `${direction}:${command}`
      commands.set(key, (commands.get(key) ?? 0) + 1)
    }
    const histogram = [...commands].map(([key, count]) => `${key}×${count}`).join(' ')
    lines.push(
      `    ${board.id} link=${link} counts=${JSON.stringify(counts)} drop=${faults.dropPercent}% traffic: ${histogram || 'none'}`,
    )
  }
  const live = await ctx.inspector
    .eval<string>(
      `
      const live = await globalThis.expo.modules.VescapeCore.getLiveState();
      return JSON.stringify({
        phase: live?.board?.phase,
        board: live?.board?.connectedBoardId,
        error: live?.board?.error,
        telemetryAgeMs: live?.board?.lastTelemetryAt ? Date.now() - live.board.lastTelemetryAt : null,
      });
    `,
      5_000,
    )
    .catch((error: unknown) => `getLiveState failed: ${String(error)}`)
  lines.push(`    app ${live}`)
  return lines.join('\n')
}

export async function runBridgeCases(options: RunBridgeCasesOptions): Promise<BridgeRunResult> {
  const device =
    options.platform === 'android'
      ? AndroidSmokeDevice.resolve(options.device, options.metroPort)
      : await IosSmokeDevice.resolve(options.device, options.metroPort)
  const hubServer = await startTestHub()
  const hubPort = hubServer.server.port
  if (!hubPort) throw new Error('Virtual Hub failed to bind a port')

  let exposed = false
  let inspector: MetroInspector | null = null
  let savedSettings: {
    overrideUrl: string | null
    autoConnect: boolean
    autoRecording: boolean
    companionPresenceEnabled: boolean
    companionPresenceCooldownMinutes: number
    selectedBoardId: string | null
  } | null = null
  const createdBoardIds = new Set<string>()
  const createdAlertRules: { boardId: string; id: string }[] = []

  try {
    await device.exposePort(hubPort)
    exposed = true

    const app = await startupStep(options.label, 'wait for the app to mount', () =>
      connectInspector(options.metroPort, device),
    )
    inspector = app
    await startupStep(options.label, 'wait for the home screen to settle', () => settleApp(app))

    if (device instanceof AndroidSmokeDevice && options.parkOnAbout) {
      await startupStep(options.label, 'park on About', async () => {
        await device.adb([
          'shell',
          'am',
          'start',
          '-W',
          '-a',
          'android.intent.action.VIEW',
          '-d',
          'vescape://settings/about',
          applicationId,
        ])
        await settleApp(app)
      })
    }

    const boardA = await hubServer.hub.create({ name: 'Smoke Core A', topology: 'direct' })
    const boardB = await hubServer.hub.create({ name: 'Smoke Core B', topology: 'direct' })

    savedSettings = await startupStep(options.label, 'apply smoke settings', () =>
      app.eval<NonNullable<typeof savedSettings>>(`
        const core = globalThis.expo.modules.VescapeCore;
        const settingsModule = globalThis.expo.modules.VescapeSettings;
        const hub = await core.getVirtualHubSettings();
        const settings = await settingsModule.getSettings();
        await core.stopBoard();
        await core.setVirtualHubOverrideUrl(${JSON.stringify(`http://127.0.0.1:${hubPort}`)});
        await settingsModule.updateSetting("autoConnect", false);
        await settingsModule.updateSetting("autoRecording", false);
        return {
          overrideUrl: hub?.overrideUrl ?? null,
          autoConnect: Boolean(settings?.autoConnect),
          autoRecording: Boolean(settings?.autoRecording),
          companionPresenceEnabled: Boolean(settings?.companionPresenceEnabled),
          companionPresenceCooldownMinutes: settings?.companionPresenceCooldownMinutes ?? 0,
          selectedBoardId: settings?.selectedBoardId ?? null,
        };
      `),
    )

    const runId = Date.now()
    const ctx: SmokeContext = {
      platform: options.platform,
      inspector: app,
      device,
      relaunch: async () => {
        ctx.inspector.close()
        await device.launch()
        ctx.inspector = await connectInspector(options.metroPort, device)
        inspector = ctx.inspector
      },
      boardA,
      boardB,
      boardAId: `smoke-core-a-${runId}`,
      boardBId: `smoke-core-b-${runId}`,
      createdBoardIds,
      createdAlertRules,
    }

    await startupStep(options.label, 'link Smoke Core A', () =>
      linkBoard(ctx, boardA.id, ctx.boardAId, 'Smoke Core A'),
    )
    await startupStep(options.label, 'link Smoke Core B', () =>
      linkBoard(ctx, boardB.id, ctx.boardBId, 'Smoke Core B'),
    )

    const suiteStart = Date.now()
    let failures = 0

    for (const item of options.cases) {
      const start = Date.now()
      try {
        const detail = await item.run(ctx)
        console.log(
          `✓ ${item.name.padEnd(22)} ${String(Date.now() - start).padStart(5)} ms  ${detail}`,
        )
      } catch (error) {
        failures += 1
        const message = error instanceof Error ? error.message : String(error)
        console.error(
          `✗ ${item.name.padEnd(22)} ${String(Date.now() - start).padStart(5)} ms  ${message}`,
        )
        console.error(await failureDiagnostics(ctx, start))
      }
    }

    const totalMs = Date.now() - suiteStart
    const passed = options.cases.length - failures
    console.log(
      `\n${options.label} (${options.platform}): ${passed}/${options.cases.length} passed in ${(totalMs / 1000).toFixed(1)}s`,
    )
    return { passed, failed: failures, total: options.cases.length }
  } finally {
    if (inspector) {
      await inspector
        .eval(
          `
          const core = globalThis.expo.modules.VescapeCore;
          const settingsModule = globalThis.expo.modules.VescapeSettings;
          await core.stopDebugReplay().catch(() => {});
          await core.stopBoard().catch(() => {});
          for (const rule of ${JSON.stringify(createdAlertRules)}) {
            await settingsModule.deleteAlertRule(rule.boardId, rule.id).catch(() => {});
          }
          for (const boardId of ${JSON.stringify([...createdBoardIds])}) {
            await settingsModule.deleteBoard(boardId).catch(() => {});
          }
          const saved = ${JSON.stringify(savedSettings)};
          if (saved) {
            await settingsModule.updateSetting("autoConnect", saved.autoConnect).catch(() => {});
            await settingsModule.updateSetting("autoRecording", saved.autoRecording).catch(() => {});
            await settingsModule.updateSetting("companionPresenceEnabled", saved.companionPresenceEnabled).catch(() => {});
            await settingsModule.updateSetting("companionPresenceCooldownMinutes", saved.companionPresenceCooldownMinutes).catch(() => {});
            await settingsModule.updateSetting("selectedBoardId", saved.selectedBoardId).catch(() => {});
            try {
              core.setVirtualHubOverrideUrl(saved.overrideUrl);
            } catch {}
          }
          return true;
          `,
          15_000,
        )
        .catch((error: unknown) => {
          console.warn(`${options.label} cleanup failed:`, error)
        })
      inspector.close()
    }
    if (exposed) {
      await device.unexposePort(hubPort).catch((error: unknown) => {
        console.warn('Virtual Hub port cleanup failed:', error)
      })
    }
    await hubServer.stop().catch((error: unknown) => {
      console.warn('Virtual Hub stop failed:', error)
    })
  }
}
