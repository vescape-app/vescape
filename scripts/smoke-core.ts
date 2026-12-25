import { applicationId } from '../src/config/appVariant.ts'
import {
  assert,
  ensureConnected,
  expectManualDisconnect,
  linkBoard,
  runBridgeCases,
  selectCases,
  waitForPhase,
  type Platform,
  type SmokeCase,
} from './lib/smokeCore.ts'
import { applyControl } from './virtual-board/control.ts'

interface Args {
  platform: Platform
  device: string | null
  metroPort: number
  cases: string[]
  parkOnAbout: boolean
  list: boolean
  help: boolean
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

const BRIDGE_CASES: SmokeCase[] = [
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
      await Bun.sleep(400)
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
    name: 'probe-while-connected',
    description:
      'A Board Probe ends the session, refuses connects, stores nothing, then frees them',
    async run(ctx) {
      await ensureConnected(ctx.inspector, ctx.boardAId)
      applyControl({ type: 'faults', faults: { handshakeDelayMs: 6_000 } }, ctx.boardB)
      const probeId = `smoke-core-probe-${Date.now()}`
      try {
        await ctx.inspector.eval(`
          globalThis.__smokeProbeActive = globalThis.expo.modules.VescapeCore
            .probeBoardLink(${JSON.stringify(ctx.boardB.id)}, ${JSON.stringify(probeId)})
            .then(() => "OK", (error) => error?.code ?? "UNKNOWN");
          return true;
        `)
        const ended = await waitForPhase(ctx.inspector, ({ phase }) => phase === 'idle')
        assert(ended.phase === 'idle', `The probe left the session ${ended.phase}`)
        const refused = await ctx.inspector.eval<string>(`
          return await globalThis.expo.modules.VescapeCore.selectBoard(${JSON.stringify(ctx.boardAId)}).then(
            () => "OK",
            (error) => error?.code ?? "UNKNOWN",
          );
        `)
        assert(refused === 'PROBE_ACTIVE', `A connect during the probe answered ${refused}`)
        await ctx.inspector.eval(
          `globalThis.expo.modules.VescapeCore.cancelBoardProbe(${JSON.stringify(probeId)}); return true;`,
        )
        const probe = await ctx.inspector.eval<string>(`
          const outcome = await globalThis.__smokeProbeActive;
          delete globalThis.__smokeProbeActive;
          return outcome;
        `)
        await expectManualDisconnect(ctx, null, 'Board Probe')
        await ensureConnected(ctx.inspector, ctx.boardAId)
        return `connect=${refused} probe=${probe} next connect ok`
      } finally {
        await ctx.inspector.eval(
          `globalThis.expo.modules.VescapeCore.cancelBoardProbe(${JSON.stringify(probeId)}); return true;`,
        )
        applyControl({ type: 'scenario', name: 'reset' }, ctx.boardB)
      }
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
  --device <serial|name>   Android serial/name, or booted iOS Simulator UDID/name
  --metro-port <port>      Metro port for CDP inspector (default: 8081)
  --case <name>            Run only the named case (repeatable)
  --park-on-about          Open About once after startup to reduce Android map rendering load
  --list                   List available smoke cases
  -h, --help               Show this help
`)
}

async function main(): Promise<void> {
  const args = readArgs(Bun.argv.slice(2))
  if (args.help) {
    printHelp()
    return
  }
  if (args.list) {
    for (const item of BRIDGE_CASES) {
      console.log(`${item.name.padEnd(22)} ${item.description}`)
    }
    return
  }

  const selected = selectCases(BRIDGE_CASES, args.cases, args.platform)
  const result = await runBridgeCases({
    label: 'smoke:core',
    platform: args.platform,
    device: args.device,
    metroPort: args.metroPort,
    cases: selected,
    parkOnAbout: args.parkOnAbout,
  })
  if (result.failed > 0) process.exitCode = 1
}

await main()
