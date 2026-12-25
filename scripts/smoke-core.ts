import { applicationId } from '../src/config/appVariant.ts'
import { listAdbDevices } from './lib/devices.ts'
import { MetroInspector } from './lib/metroInspector.ts'
import type { VirtualBoard } from './virtual-board/board.ts'
import { applyControl } from './virtual-board/control.ts'
import { startTestHub } from './virtual-board/native-tests.ts'

type Platform = 'android' | 'ios'

interface Args {
  platform: Platform
  device: string | null
  metroPort: number
  cases: string[]
  parkOnAbout: boolean
  list: boolean
  help: boolean
}

interface LiveBoardState {
  phase: string
  error: string | null
  connectedBoardId: string | null
  linkIntegrity: string | null
  connectionSeq: number
  lastTelemetryAt: number | null
}

interface LiveState {
  board: LiveBoardState
}

interface SmokeContext {
  platform: Platform
  inspector: MetroInspector
  boardA: VirtualBoard
  boardB: VirtualBoard
  emulated131: () => Promise<VirtualBoard>
  boardAId: string
  boardBId: string
  createdBoardIds: Set<string>
  createdAlertRules: { boardId: string; id: string }[]
}

interface SmokeCase {
  name: string
  description: string
  run: (ctx: SmokeContext) => Promise<string>
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function readArgs(argv: string[]): Args {
  const args: Args = {
    platform: 'android',
    device: null,
    metroPort: 8081,
    cases: [],
    parkOnAbout: false,
    list: false,
    help: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const next = () => {
      const value = argv[i + 1]
      if (!value || value.startsWith('-')) throw new Error(`Missing value for ${arg}`)
      i += 1
      return value
    }
    if (arg === '--platform') {
      const value = next()
      if (value !== 'android' && value !== 'ios') {
        throw new Error(`Unknown platform "${value}"; expected android or ios`)
      }
      args.platform = value
    } else if (arg === '--device') {
      args.device = next()
    } else if (arg === '--metro-port') {
      const port = Number(next())
      if (!Number.isInteger(port) || port <= 0) throw new Error('Invalid --metro-port')
      args.metroPort = port
    } else if (arg === '--case') {
      args.cases.push(next())
    } else if (arg.startsWith('--case=')) {
      const value = arg.slice('--case='.length)
      if (!value) throw new Error('Missing value for --case')
      args.cases.push(value)
    } else if (arg === '--list') {
      args.list = true
    } else if (arg === '--park-on-about') {
      args.parkOnAbout = true
    } else if (arg === '--help' || arg === '-h') {
      args.help = true
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }
  return args
}

function resolveAndroidSerial(requested: string | null): string {
  const phones = listAdbDevices().filter((device) => !device.isWatch)
  if (requested) {
    const match = phones.find(
      (device) =>
        device.serial === requested ||
        device.name === requested ||
        device.expoName === requested ||
        device.hardware === requested,
    )
    if (!match) throw new Error(`Android device "${requested}" not found`)
    return match.serial
  }
  if (phones.length === 0) throw new Error('No Android phone or emulator connected')
  return phones[0].serial
}

async function runAdb(serial: string, args: string[]): Promise<void> {
  const proc = Bun.spawn(['adb', '-s', serial, ...args], {
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
  if (code !== 0) {
    throw new Error(`adb -s ${serial} ${args.join(' ')} failed (${code}): ${stderr.trim()}`)
  }
}

async function getLiveState(inspector: MetroInspector): Promise<LiveState> {
  return inspector.eval<LiveState>(
    `return await globalThis.expo.modules.VescapeCore.getLiveState()`,
  )
}

async function waitForPhase(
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

const APP_MOUNTED_EXPRESSION =
  'globalThis.expo?.modules?.VescapeCore?.listenerCount("onLiveState") > 0'
const RESPONSIVE_QUIET_MS = 3_000
const RESPONSIVE_MAX_PROBE_MS = 500
const RESPONSIVE_TIMEOUT_MS = 45_000

async function startupStep<T>(name: string, run: () => Promise<T>): Promise<T> {
  const startedAt = Date.now()
  const elapsed = () => `${((Date.now() - startedAt) / 1000).toFixed(1)} s`
  try {
    const result = await run()
    console.log(`startup: ${name} ${elapsed()}`)
    return result
  } catch (error) {
    throw new Error(
      `smoke:core startup failed at "${name}" after ${elapsed()}; no smoke case ran: ${error instanceof Error ? error.message : String(error)}`,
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

async function ensureConnected(
  inspector: MetroInspector,
  boardId: string,
  timeoutMs = 15_000,
): Promise<LiveBoardState> {
  await inspector.eval(
    `await globalThis.expo.modules.VescapeCore.selectBoard(${JSON.stringify(boardId)}); return true;`,
    20_000,
  )
  const board = await waitForPhase(
    inspector,
    (state) => state.phase === 'connected' && state.connectedBoardId === boardId,
    timeoutMs,
  )
  assert(
    board.phase === 'connected' && board.connectedBoardId === boardId,
    `Expected connected to ${boardId}, got phase=${board.phase} board=${board.connectedBoardId} error=${board.error}`,
  )
  await waitForTelemetryFlow(inspector, boardId)
  return board
}

export const CASES: SmokeCase[] = [
  {
    name: 'old-link',
    description: 'Reject board with missing link.transport (NO_LINK)',
    async run(ctx) {
      const legacyId = `smoke-core-legacy-${Date.now()}`
      ctx.createdBoardIds.add(legacyId)
      const result = await ctx.inspector.eval<{
        rejected: boolean
        code: string | null
        phase: string
      }>(`
        const core = globalThis.expo.modules.VescapeCore;
        const settings = globalThis.expo.modules.VescapeSettings;
        await core.stopBoard();
        const now = Date.now();
        await settings.upsertBoard({
          id: ${JSON.stringify(legacyId)},
          name: "Smoke Legacy Link",
          createdAt: now,
          updatedAt: now,
          link: { bleId: ${JSON.stringify(ctx.boardA.id)} },
        });
        let rejected = false;
        let code = null;
        try {
          await core.selectBoard(${JSON.stringify(legacyId)});
        } catch (err) {
          rejected = true;
          code = err?.code ?? null;
        }
        const live = await core.getLiveState();
        return { rejected, code, phase: live.board.phase };
      `)
      assert(result.rejected, 'Expected selectBoard on legacy link to reject')
      assert(result.code === 'NO_LINK', `Expected NO_LINK, got ${result.code}`)
      assert(result.phase === 'idle', `Expected idle phase, got ${result.phase}`)
      return `code=${result.code} phase=${result.phase}`
    },
  },
  {
    name: 'link-auto-recording',
    description: 'Auto-recording enabled during link finalize does not tombstone board (#742)',
    async run(ctx) {
      const freshId = `smoke-core-autorec-${Date.now()}`
      ctx.createdBoardIds.add(freshId)
      try {
        await ctx.inspector.eval(`
          const core = globalThis.expo.modules.VescapeCore;
          const settings = globalThis.expo.modules.VescapeSettings;
          await core.stopBoard();
          await settings.updateSetting("autoRecording", true);
          return true;
        `)
        await linkBoard(ctx, ctx.boardA.id, freshId, 'Smoke AutoRec Board')
        const found = await ctx.inspector.eval<boolean>(`
          const boards = await globalThis.expo.modules.VescapeSettings.getBoards();
          return boards.some((b) => b.id === ${JSON.stringify(freshId)});
        `)
        assert(found, 'Newly linked board disappeared (tombstoned by auto-recording)')
        await ensureConnected(ctx.inspector, freshId)
        return `board=${freshId} visible & connected`
      } finally {
        await ctx.inspector.eval(`
          const core = globalThis.expo.modules.VescapeCore;
          const settings = globalThis.expo.modules.VescapeSettings;
          await core.stopBoard();
          await settings.updateSetting("autoRecording", false);
          return true;
        `)
      }
    },
  },
  {
    name: 'connect-overlap',
    description: 'Switch boards mid-handshake without hanging',
    async run(ctx) {
      applyControl({ type: 'faults', faults: { handshakeDelayMs: 4_000 } }, ctx.boardA)
      try {
        await ctx.inspector.eval(`
          const core = globalThis.expo.modules.VescapeCore;
          await core.stopBoard();
          const t0 = Date.now();
          globalThis.__smokeOverlap = {
            t0,
            p1: core.selectBoard(${JSON.stringify(ctx.boardAId)}).then(
              () => Date.now() - t0,
              () => Date.now() - t0,
            ),
          };
          return true;
        `)
        await Bun.sleep(300)
        const result = await ctx.inspector.eval<{ r1Ms: number; r2Ms: number }>(`
          const core = globalThis.expo.modules.VescapeCore;
          const pending = globalThis.__smokeOverlap;
          delete globalThis.__smokeOverlap;
          const p2 = core.selectBoard(${JSON.stringify(ctx.boardBId)}).then(
            () => Date.now() - pending.t0,
            () => Date.now() - pending.t0,
          );
          const [r1Ms, r2Ms] = await Promise.all([pending.p1, p2]);
          return { r1Ms, r2Ms };
        `)
        const state = await waitForPhase(
          ctx.inspector,
          (board) => board.phase === 'connected' && board.connectedBoardId === ctx.boardBId,
          15_000,
        )
        assert(
          state.phase === 'connected' && state.connectedBoardId === ctx.boardBId,
          `Expected board B connected, got phase=${state.phase} board=${state.connectedBoardId}`,
        )
        return `r1=${result.r1Ms}ms r2=${result.r2Ms}ms active=B`
      } finally {
        applyControl({ type: 'scenario', name: 'reset' }, ctx.boardA)
      }
    },
  },
  {
    name: 'switch-and-history',
    description: 'Switch connected boards cleanly and persist ended ride session',
    async run(ctx) {
      await ensureConnected(ctx.inspector, ctx.boardAId)
      const before = await ctx.inspector.eval<{ sessions: unknown[] }>(`
        return await globalThis.expo.modules.VescapeHistory.getRideHistoryPage({
          boardId: ${JSON.stringify(ctx.boardAId)},
          limit: 10,
        });
      `)
      await ctx.inspector.eval(`
        globalThis.expo.modules.VescapeCore.setTelemetryRecordingEnabled(true);
        return true;
      `)
      applyControl({ type: 'input', input: { leftPad: true, rightPad: true } }, ctx.boardA)
      applyControl({ type: 'cruise', speedKmh: 20 }, ctx.boardA)
      await Bun.sleep(3_000)
      applyControl({ type: 'cruise', speedKmh: null }, ctx.boardA)
      applyControl(
        { type: 'input', input: { leftPad: false, rightPad: false, throttle: 0 } },
        ctx.boardA,
      )

      await ensureConnected(ctx.inspector, ctx.boardBId)
      await Bun.sleep(500)
      const after = await ctx.inspector.eval<{
        sessions: { sampleCount?: number; endAtMs?: number | null }[]
      }>(`
        return await globalThis.expo.modules.VescapeHistory.getRideHistoryPage({
          boardId: ${JSON.stringify(ctx.boardAId)},
          limit: 10,
        });
      `)
      await ctx.inspector.eval(`
        globalThis.expo.modules.VescapeCore.setTelemetryRecordingEnabled(false);
        return true;
      `)
      const beforeCount = before.sessions?.length ?? 0
      const afterCount = after.sessions?.length ?? 0
      assert(
        afterCount > beforeCount,
        `Expected ride count to increase (${beforeCount} -> ${afterCount})`,
      )
      return `rides ${beforeCount}->${afterCount}`
    },
  },
  {
    name: 'silent-drop',
    description: 'Recover to connected after silent 100% packet drop (#744)',
    async run(ctx) {
      await ensureConnected(ctx.inspector, ctx.boardAId)
      applyControl({ type: 'faults', faults: { dropPercent: 100 } }, ctx.boardA)
      try {
        const dropped = await waitForPhase(
          ctx.inspector,
          (board) => board.phase !== 'connected',
          18_000,
        )
        assert(
          dropped.phase !== 'connected',
          `Expected stale disconnect under 100% drop, stayed phase=${dropped.phase}`,
        )
        applyControl({ type: 'faults', faults: { dropPercent: 0 } }, ctx.boardA)
        const recovered = await waitForPhase(
          ctx.inspector,
          (board) => board.phase === 'connected' && board.connectedBoardId === ctx.boardAId,
          15_000,
        )
        assert(
          recovered.phase === 'connected',
          `Stalled after drop cleared: phase=${recovered.phase} error=${recovered.error}`,
        )
        return `${dropped.phase}(${dropped.error ?? 'none'}) -> connected`
      } finally {
        applyControl({ type: 'scenario', name: 'reset' }, ctx.boardA)
      }
    },
  },
  {
    name: 'reconnecting-error',
    description: 'Persist disconnect error across reconnect refusals then recover',
    async run(ctx) {
      await ensureConnected(ctx.inspector, ctx.boardAId)
      applyControl({ type: 'faults', faults: { refuseConnects: 3 } }, ctx.boardA)
      applyControl({ type: 'drop-link' }, ctx.boardA)
      try {
        const reconnecting = await waitForPhase(
          ctx.inspector,
          (board) =>
            (board.phase === 'reconnecting' || board.phase === 'rescanning') &&
            Boolean(board.error),
          10_000,
        )
        assert(
          Boolean(reconnecting.error),
          `Expected non-empty reconnect error, got phase=${reconnecting.phase} error=${reconnecting.error}`,
        )
        const recovered = await waitForPhase(
          ctx.inspector,
          (board) => board.phase === 'connected' && board.connectedBoardId === ctx.boardAId,
          20_000,
        )
        assert(
          recovered.phase === 'connected',
          `Failed to recover after refusals: phase=${recovered.phase} error=${recovered.error}`,
        )
        return `${reconnecting.phase}(${reconnecting.error}) -> connected`
      } finally {
        applyControl({ type: 'scenario', name: 'reset' }, ctx.boardA)
      }
    },
  },
  {
    name: 'alerts',
    description: 'Upsert rules, drive telemetry, and exercise alert test + geiger simulation',
    async run(ctx) {
      await ensureConnected(ctx.inspector, ctx.boardAId)
      const speedRuleId = `smoke-core:speed:${Date.now()}`
      ctx.createdAlertRules.push({ boardId: ctx.boardAId, id: speedRuleId })
      const now = Date.now()
      await ctx.inspector.eval(`
        const core = globalThis.expo.modules.VescapeCore;
        const settings = globalThis.expo.modules.VescapeSettings;
        await settings.upsertAlertRule({
          id: ${JSON.stringify(speedRuleId)},
          boardId: ${JSON.stringify(ctx.boardAId)},
          controlId: "speed",
          threshold: 15,
          thresholdMax: null,
          enabled: true,
          spec: "beep:high",
          createdAt: ${now},
          repeatEverySeconds: 3,
        });
        core.reloadAlertRules();
        return true;
      `)
      applyControl({ type: 'input', input: { leftPad: true, rightPad: true } }, ctx.boardA)
      applyControl({ type: 'cruise', speedKmh: 25 }, ctx.boardA)
      applyControl({ type: 'soc', soc: 20 }, ctx.boardA)
      await Bun.sleep(1_500)
      await ctx.inspector.eval(`
        const core = globalThis.expo.modules.VescapeCore;
        core.startAlertTest([
          {
            id: "smoke-test-rule",
            metric: "speed",
            direction: "above",
            threshold: 20,
            sound: "beep:high",
            haptic: "none",
            repeatEverySeconds: 2,
          },
        ]);
        core.updateAlertTest(30);
        return true;
      `)
      await Bun.sleep(250)
      await ctx.inspector.eval(`
        const core = globalThis.expo.modules.VescapeCore;
        core.stopAlertTest();
        core.startGeigerSimulation("geiger:mid", 60);
        return true;
      `)
      await Bun.sleep(250)
      await ctx.inspector.eval(`
        globalThis.expo.modules.VescapeCore.stopGeigerSimulation();
        return true;
      `)
      applyControl({ type: 'scenario', name: 'reset' }, ctx.boardA)
      return 'rules + alertTest + geiger ok'
    },
  },
  {
    name: 'warnings',
    description: 'Trigger cell-spread board warning, verify payloadJson, and clear warnings',
    async run(ctx) {
      await ensureConnected(ctx.inspector, ctx.boardAId)
      await ctx.inspector.eval(`
        await globalThis.expo.modules.VescapeHistory.clearAllBoardWarnings(${JSON.stringify(ctx.boardAId)});
        return true;
      `)
      applyControl(
        { type: 'overrides', overrides: { weakCell: 3, weakCellSagMv: 350 } },
        ctx.boardA,
      )
      applyControl({ type: 'input', input: { leftPad: true, rightPad: true } }, ctx.boardA)
      applyControl({ type: 'cruise', speedKmh: 18 }, ctx.boardA)
      try {
        const deadline = Date.now() + 25_000
        let cellSpread: { kind: string; payloadJson: string } | null = null
        while (Date.now() < deadline) {
          const warnings = await ctx.inspector.eval<
            { boardId: string; kind: string; payloadJson: string }[]
          >(`return await globalThis.expo.modules.VescapeHistory.getBoardWarnings()`)
          cellSpread =
            warnings.find((w) => w.boardId === ctx.boardAId && w.kind === 'cell-spread') ?? null
          if (cellSpread) break
          await Bun.sleep(400)
        }
        assert(cellSpread, 'Expected cell-spread warning to be raised')
        const parsed = JSON.parse(cellSpread.payloadJson) as Record<string, unknown>
        const keys = Object.keys(parsed)
        const sorted = [...keys].sort()
        assert(
          JSON.stringify(keys) === JSON.stringify(sorted),
          `Expected sorted payloadJson keys, got ${keys.join(',')}`,
        )
        await ctx.inspector.eval(`
          await globalThis.expo.modules.VescapeHistory.clearAllBoardWarnings(${JSON.stringify(ctx.boardAId)});
          return true;
        `)
        const remaining = await ctx.inspector.eval<{ boardId: string }[]>(
          `return await globalThis.expo.modules.VescapeHistory.getBoardWarnings()`,
        )
        assert(
          !remaining.some((w) => w.boardId === ctx.boardAId),
          'Expected warnings for Board A to be cleared',
        )
        return `cell-spread raised & cleared (${keys.join(',')})`
      } finally {
        applyControl({ type: 'scenario', name: 'reset' }, ctx.boardA)
      }
    },
  },
  {
    name: 'remote-tilt',
    description: 'Exercise Remote Tilt lifecycle on emulated Refloat 1.3.1',
    async run(ctx) {
      const board = await ctx.emulated131()
      const boardId = `smoke-core-emu131-${Date.now()}`
      await linkBoard(ctx, board.id, boardId, 'Smoke Emulated 1.3.1')
      await ensureConnected(ctx.inspector, boardId, 20_000)
      const step1 = await ctx.inspector.eval<{
        holdOk: boolean
        holdPhase: string | null
        lockOk: boolean
        lockPhase: string | null
        releaseOk: boolean
      }>(`
        const config = globalThis.expo.modules.VescapeConfig;
        const holdOk = await config.setRemoteTilt(0.4);
        const holdState = await config.getRemoteTiltState();
        const lockOk = await config.lockRemoteTilt(0.4);
        const lockState = await config.getRemoteTiltState();
        const releaseOk = await config.releaseRemoteTilt(0.4, 200);
        return {
          holdOk,
          holdPhase: holdState?.phase ?? null,
          lockOk,
          lockPhase: lockState?.phase ?? null,
          releaseOk,
        };
      `)
      await Bun.sleep(2_600)
      const step2 = await ctx.inspector.eval<{
        afterRelease: string | null
        afterMovePhase: string | null
      }>(`
        const config = globalThis.expo.modules.VescapeConfig;
        const afterReleaseState = await config.getRemoteTiltState();
        await config.setRemoteTilt(0.4);
        await config.startBoardMove(0.5).catch(() => false);
        const afterMoveState = await config.getRemoteTiltState();
        await config.stopRemoteTilt().catch(() => {});
        return {
          afterRelease: afterReleaseState?.phase ?? null,
          afterMovePhase: afterMoveState?.phase ?? null,
        };
      `)
      const result = { ...step1, ...step2 }
      assert(
        result.holdOk && result.holdPhase === 'holding',
        `Expected holding, got ${JSON.stringify(result)}`,
      )
      assert(
        result.lockOk && result.lockPhase === 'locked',
        `Expected locked, got ${JSON.stringify(result)}`,
      )
      assert(
        result.releaseOk && result.afterRelease === null,
        `Expected release decay to null, got ${JSON.stringify(result)}`,
      )
      assert(
        result.afterMovePhase === null,
        `Expected startBoardMove to stop tilt, got ${result.afterMovePhase}`,
      )
      return 'hold -> lock -> release -> stop-on-move ok'
    },
  },
  {
    name: 'diag-threading-replay',
    description: 'Verify diagnostics export, concurrent bridge calls, and debug replay lifecycle',
    async run(ctx) {
      await ensureConnected(ctx.inspector, ctx.boardAId)
      const result = await ctx.inspector.eval<{
        burstMs: number
        eventCount: number
        fixtureCount: number
        replayActive: boolean
        replayAfterStop: unknown
      }>(`
        const core = globalThis.expo.modules.VescapeCore;
        const config = globalThis.expo.modules.VescapeConfig;
        const history = globalThis.expo.modules.VescapeHistory;
        const t0 = Date.now();
        const [live, boardCfg, motorCfg, warnings, tunes, diagStatus, events] = await Promise.all([
          core.getLiveState(),
          config.getBoardConfigValues(),
          config.getMotorConfigValues(),
          history.getBoardWarnings(),
          config.getTuneProfiles(${JSON.stringify(ctx.boardAId)}, null),
          history.getDiagnosticStatus(),
          history.getDiagnosticEvents({ limit: 20 }),
        ]);
        const burstMs = Date.now() - t0;
        if (!live?.board || !diagStatus || !Array.isArray(warnings) || !Array.isArray(tunes)) {
          throw new Error("Unexpected bridge payload in concurrent burst");
        }
        const fixtures = await core.listBundledDebugFixtures();
        const targetFixture = fixtures.find((f) => f.name === "replay-synthetic-bms.jsonl") ?? fixtures[0];
        if (!targetFixture) throw new Error("No bundled debug fixtures found");
        await core.startDebugReplay(targetFixture.name, { loop: false });
        return {
          burstMs,
          eventCount: Array.isArray(events) ? events.length : 0,
          fixtureCount: fixtures.length,
        };
      `)
      await Bun.sleep(800)
      const replay = await ctx.inspector.eval<{
        replayActive: boolean
        replayAfterStop: unknown
      }>(`
        const core = globalThis.expo.modules.VescapeCore;
        const activeState = await core.getDebugReplayState();
        await core.stopDebugReplay();
        const afterStop = await core.getDebugReplayState();
        return {
          replayActive: Boolean(activeState),
          replayAfterStop: afterStop ?? null,
        };
      `)
      assert(replay.replayActive, 'Expected debug replay state to be active')
      assert(replay.replayAfterStop === null, 'Expected debug replay state to clear after stop')
      return `burst=${result.burstMs}ms events=${result.eventCount} fixtures=${result.fixtureCount} replay=ok`
    },
  },
]

function printHelp(): void {
  console.log(`bun run smoke:core [options]

Fast in-app Virtual Hub + native bridge smoke suite (no Maestro).
Requires Metro and the dev app (${applicationId}) running on the target simulator/emulator.

Options:
  --platform android|ios   Target platform (default: android)
  --device <serial|name>   Android device serial/name for adb reverse
  --metro-port <port>      Metro port for CDP inspector (default: 8081)
  --case <name>            Run only the named case (repeatable)
  --park-on-about          Open About once after startup to reduce Android map rendering load
  --list                   List available smoke cases
  -h, --help               Show this help
`)
}

export function selectSmokeCoreCases(requested: readonly string[]): SmokeCase[] {
  if (requested.length === 0) return CASES
  return requested.map((name) => {
    const match = CASES.find((item) => item.name === name)
    if (!match) {
      throw new Error(
        `Unknown case "${name}". Available: ${CASES.map((item) => item.name).join(', ')}`,
      )
    }
    return match
  })
}

export async function runSmokeCore(options: {
  label?: string
  platform: Platform
  device: string | null
  metroPort: number
  cases: readonly SmokeCase[]
  parkOnAbout?: boolean
}): Promise<{ passed: number; failed: number; total: number }> {
  const label = options.label ?? 'smoke:core'
  const selected = options.cases
  const androidSerial = options.platform === 'android' ? resolveAndroidSerial(options.device) : null
  const hubServer = await startTestHub()
  const hubPort = hubServer.server.port
  if (!hubPort) throw new Error('Virtual Hub failed to bind a port')

  let reversed = false
  let inspector: MetroInspector | null = null
  let savedSettings: {
    overrideUrl: string | null
    autoConnect: boolean
    autoRecording: boolean
  } | null = null
  const createdBoardIds = new Set<string>()
  const createdAlertRules: { boardId: string; id: string }[] = []
  let emulatedBoard: VirtualBoard | null = null

  try {
    if (androidSerial) {
      await runAdb(androidSerial, ['reverse', `tcp:${hubPort}`, `tcp:${hubPort}`])
      reversed = true
    }

    const app = await startupStep('wait for the app to mount', () =>
      MetroInspector.connect(options.metroPort, applicationId, APP_MOUNTED_EXPRESSION),
    )
    inspector = app
    await startupStep('wait for the home screen to settle', () => settleApp(app))

    if (androidSerial && options.parkOnAbout) {
      await startupStep('park on About', async () => {
        await runAdb(androidSerial, [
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

    savedSettings = await startupStep('apply smoke settings', () =>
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
        };
      `),
    )

    const runId = Date.now()
    const ctx: SmokeContext = {
      platform: options.platform,
      inspector,
      boardA,
      boardB,
      emulated131: async () => {
        if (!emulatedBoard) {
          emulatedBoard = await hubServer.hub.create({
            name: 'Smoke Core Emu 131',
            vesc: '6.05',
            refloat: '1.3.1',
            topology: 'direct',
          })
        }
        return emulatedBoard
      },
      boardAId: `smoke-core-a-${runId}`,
      boardBId: `smoke-core-b-${runId}`,
      createdBoardIds,
      createdAlertRules,
    }

    await startupStep('link Smoke Core A', () =>
      linkBoard(ctx, boardA.id, ctx.boardAId, 'Smoke Core A'),
    )
    await startupStep('link Smoke Core B', () =>
      linkBoard(ctx, boardB.id, ctx.boardBId, 'Smoke Core B'),
    )

    const suiteStart = Date.now()
    let failures = 0

    for (const item of selected) {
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
    const passed = selected.length - failures
    console.log(
      `\n${label} (${options.platform}): ${passed}/${selected.length} passed in ${(totalMs / 1000).toFixed(1)}s`,
    )
    return { passed, failed: failures, total: selected.length }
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
            try {
              core.setVirtualHubOverrideUrl(saved.overrideUrl);
            } catch {}
          }
          return true;
          `,
          15_000,
        )
        .catch((error: unknown) => {
          console.warn(`${label} cleanup failed:`, error)
        })
      inspector.close()
    }
    if (androidSerial && reversed) {
      await runAdb(androidSerial, ['reverse', '--remove', `tcp:${hubPort}`]).catch(
        (error: unknown) => {
          console.warn('adb reverse cleanup failed:', error)
        },
      )
    }
    await hubServer.stop().catch((error: unknown) => {
      console.warn('Virtual Hub stop failed:', error)
    })
  }
}

async function main(): Promise<void> {
  const args = readArgs(Bun.argv.slice(2))
  if (args.help) {
    printHelp()
    return
  }
  if (args.list) {
    for (const item of CASES) {
      console.log(`${item.name.padEnd(22)} ${item.description}`)
    }
    return
  }

  const selected = selectSmokeCoreCases(args.cases)
  const result = await runSmokeCore({
    label: 'smoke:core',
    platform: args.platform,
    device: args.device,
    metroPort: args.metroPort,
    cases: selected,
    parkOnAbout: args.parkOnAbout,
  })
  if (result.failed > 0) process.exitCode = 1
}

if (import.meta.main) {
  await main()
}
