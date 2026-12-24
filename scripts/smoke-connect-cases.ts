import { distanceMeters } from '../src/helpers/mapGeometry.ts'
import {
  assert,
  ensureConnected,
  getLiveState,
  waitForPhase,
  type SmokeCase,
  type SmokeContext,
} from './lib/smokeCore.ts'
import { openingPosition, recordCamera, waitForCameraMove } from './lib/smokeCamera.ts'
import { AndroidSmokeDevice } from './lib/smokeDevice.ts'
import { companionAddress } from './virtual-board/companion.ts'
import { applyControl } from './virtual-board/control.ts'

const SETTLE_MS = 3_000
const ACTIVITY_STOP_MS = 3_000
const MAP_RESTARTS = 3
const MAP_TOLERANCE_M = 100
const PHONE_POSITION = { longitude: 17.0389, latitude: 51.1079 }

const core = 'globalThis.expo.modules.VescapeCore'
const settings = 'globalThis.expo.modules.VescapeSettings'
const accessories = 'globalThis.expo.modules.VescapeAccessories'

const run = (ctx: SmokeContext, body: string) => ctx.inspector.eval(`${body}; return true;`)

const updateSetting = (ctx: SmokeContext, key: string, value: unknown) =>
  run(ctx, `await ${settings}.updateSetting(${JSON.stringify(key)}, ${JSON.stringify(value)})`)

const riderStop = (ctx: SmokeContext) => run(ctx, `await ${core}.stopBoard()`)

const selectOnly = (ctx: SmokeContext, boardId: string) =>
  updateSetting(ctx, 'selectedBoardId', boardId)

const selectedBoardId = (ctx: SmokeContext) =>
  ctx.inspector.eval<string | null>(
    `return (await ${settings}.getSettings()).selectedBoardId ?? null;`,
  )

function android(ctx: SmokeContext): AndroidSmokeDevice {
  assert(ctx.device instanceof AndroidSmokeDevice, 'This case needs an Android device')
  return ctx.device
}

async function relaunch(ctx: SmokeContext): Promise<void> {
  await ctx.device.kill()
  await ctx.relaunch()
}

async function expectConnected(ctx: SmokeContext, boardId: string, why: string): Promise<void> {
  const board = await waitForPhase(
    ctx.inspector,
    (state) => state.phase === 'connected' && state.connectedBoardId === boardId,
    30_000,
  )
  assert(
    board.phase === 'connected' && board.connectedBoardId === boardId,
    `${why}: expected ${boardId} connected, got ${JSON.stringify(board)}`,
  )
}

async function expectStaysIdle(ctx: SmokeContext, why: string): Promise<void> {
  await Bun.sleep(SETTLE_MS)
  const { board } = await getLiveState(ctx.inspector)
  assert(board.phase === 'idle', `${why}: expected idle, got ${JSON.stringify(board)}`)
}

async function expectManualDisconnect(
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

async function connectCode(ctx: SmokeContext, boardId: string): Promise<string> {
  return ctx.inspector.eval<string>(`
    return await ${core}.selectBoard(${JSON.stringify(boardId)}).then(
      () => "OK",
      (error) => error?.code ?? "UNKNOWN",
    );
  `)
}

async function withCompanion(
  ctx: SmokeContext,
  body: (device: AndroidSmokeDevice, associationId: string) => Promise<string>,
): Promise<string> {
  const device = android(ctx)
  const address = companionAddress(ctx.boardB.id)
  const associationId = await device.associateCompanion(address)
  try {
    await updateSetting(ctx, 'autoConnect', true)
    await updateSetting(ctx, 'companionPresenceEnabled', true)
    return await body(device, associationId)
  } finally {
    await device.companionDisappeared(associationId).catch((error: unknown) => {
      console.warn('Companion presence cleanup failed:', error)
    })
    await ctx.relaunch()
    await updateSetting(ctx, 'companionPresenceEnabled', false)
    await updateSetting(ctx, 'autoConnect', false)
    await riderStop(ctx)
    await device.disassociateCompanion(address)
    ctx.boardA.setInRange(true)
  }
}

async function waitForHubLink(board: SmokeContext['boardA'], timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (board.status().link === 'linked') return true
    await Bun.sleep(200)
  }
  return false
}

async function waitForAbsentBoard(ctx: SmokeContext): Promise<void> {
  await riderStop(ctx)
  await updateSetting(ctx, 'autoConnect', true)
  ctx.boardA.setInRange(false)
  await selectOnly(ctx, ctx.boardAId)
  await relaunch(ctx)
  await expectStaysIdle(ctx, 'launch without the Board')
}

async function stopWaiting(ctx: SmokeContext): Promise<void> {
  ctx.boardA.setInRange(true)
  await updateSetting(ctx, 'autoConnect', false)
}

async function cameraDetourAfterRestart(ctx: SmokeContext): Promise<number> {
  const device = android(ctx)
  await device.setLocationEnabled(false)
  try {
    await relaunch(ctx)
    await Bun.sleep(1_000)
    await recordCamera(ctx.inspector)
  } finally {
    await device.setLocationEnabled(true)
  }
  const opening = await openingPosition(ctx.inspector)
  await device.setPosition(PHONE_POSITION.longitude, PHONE_POSITION.latitude)
  const centers = await waitForCameraMove(ctx.inspector, 20_000)
  const furthestM = Math.max(...centers.map((center) => distanceMeters(center, PHONE_POSITION)))
  return Math.max(0, furthestM - distanceMeters(opening, PHONE_POSITION))
}

export const CONNECT_CASES: SmokeCase[] = [
  {
    name: 'map-after-restart',
    platform: 'android',
    description: 'The first GPS fix after a restart moves the map straight to the phone',
    async run(ctx) {
      if (!android(ctx).isEmulator) return 'skipped: only an emulator can set its position'
      await riderStop(ctx)
      const detoursM: number[] = []
      for (let i = 0; i < MAP_RESTARTS; i += 1) {
        detoursM.push(Math.round(await cameraDetourAfterRestart(ctx)))
      }
      assert(
        detoursM.every((detourM) => detourM <= MAP_TOLERANCE_M),
        `The map flew away from the phone by ${detoursM.join(', ')} m`,
      )
      return `detours ${detoursM.join(', ')} m`
    },
  },
  {
    name: 'launch-after-stop',
    description: 'Launch auto-connects, except after a rider stop or with the setting off',
    async run(ctx) {
      try {
        await updateSetting(ctx, 'autoConnect', true)
        await ensureConnected(ctx.inspector, ctx.boardAId)
        await riderStop(ctx)
        await expectManualDisconnect(ctx, ctx.boardAId, 'rider stop')
        await relaunch(ctx)
        await expectStaysIdle(ctx, 'launch after a rider stop')

        await selectOnly(ctx, ctx.boardAId)
        await expectManualDisconnect(ctx, null, 'selecting a Board')
        await relaunch(ctx)
        await expectConnected(ctx, ctx.boardAId, 'launch')

        await updateSetting(ctx, 'autoConnect', false)
        await riderStop(ctx)
        await selectOnly(ctx, ctx.boardAId)
        await relaunch(ctx)
        await expectStaysIdle(ctx, 'launch with auto-connect off')
        return 'stopped=idle selected=connected off=idle'
      } finally {
        await updateSetting(ctx, 'autoConnect', false)
      }
    },
  },
  {
    name: 'launch-waits-for-board',
    description: 'Launch stays idle while the Board is out of range and connects when it appears',
    async run(ctx) {
      try {
        await waitForAbsentBoard(ctx)
        ctx.boardA.setInRange(true)
        const startedAt = Date.now()
        await expectConnected(ctx, ctx.boardAId, 'the Board coming into range')
        return `idle while away, connected ${Date.now() - startedAt} ms after it appeared`
      } finally {
        await stopWaiting(ctx)
      }
    },
  },
  {
    name: 'hidden-app-does-not-wait',
    platform: 'android',
    description: 'A hidden app leaves a Board that appears alone, and opening the app connects it',
    async run(ctx) {
      const device = android(ctx)
      try {
        await waitForAbsentBoard(ctx)
        await device.hide()
        await Bun.sleep(ACTIVITY_STOP_MS)
        ctx.boardA.setInRange(true)
        assert(!(await waitForHubLink(ctx.boardA, 5_000)), 'The hidden app connected the Board')
        await device.reopen()
        await expectConnected(ctx, ctx.boardAId, 'opening the app')
        return 'hidden=untouched reopened=connected'
      } finally {
        await device.reopen()
        await stopWaiting(ctx)
      }
    },
  },
  {
    name: 'stop-while-loading',
    description: 'A rider stop right after connect cancels it, stores it, and frees the next one',
    async run(ctx) {
      await riderStop(ctx)
      await selectOnly(ctx, ctx.boardBId)
      const code = await ctx.inspector.eval<string>(`
        const connect = ${core}.selectBoard(${JSON.stringify(ctx.boardAId)}).then(
          () => "OK",
          (error) => error?.code ?? "UNKNOWN",
        );
        await ${core}.stopBoard();
        return await connect;
      `)
      await expectStaysIdle(ctx, 'stop while loading')
      await expectManualDisconnect(ctx, ctx.boardAId, 'stop while loading')
      await ensureConnected(ctx.inspector, ctx.boardAId)
      await expectManualDisconnect(ctx, null, 'rider connect')
      return `connect answered ${code}, next connect ok`
    },
  },
  {
    name: 'probe-while-connected',
    description:
      'A Board Probe ends the session, refuses connects, stores nothing, then frees them',
    async run(ctx) {
      await ensureConnected(ctx.inspector, ctx.boardAId)
      applyControl({ type: 'faults', faults: { handshakeDelayMs: 6_000 } }, ctx.boardB)
      const probeId = `smoke-connect-probe-${Date.now()}`
      try {
        await run(
          ctx,
          `globalThis.__smokeConnectProbe = ${core}
            .probeBoardLink(${JSON.stringify(ctx.boardB.id)}, ${JSON.stringify(probeId)})
            .then(() => "OK", (error) => error?.code ?? "UNKNOWN")`,
        )
        const ended = await waitForPhase(ctx.inspector, ({ phase }) => phase === 'idle')
        assert(ended.phase === 'idle', `The probe left the session ${ended.phase}`)
        const refused = await connectCode(ctx, ctx.boardAId)
        assert(refused === 'PROBE_ACTIVE', `A connect during the probe answered ${refused}`)
        await run(ctx, `${core}.cancelBoardProbe(${JSON.stringify(probeId)})`)
        const probe = await ctx.inspector.eval<string>(`
          const outcome = await globalThis.__smokeConnectProbe;
          delete globalThis.__smokeConnectProbe;
          return outcome;
        `)
        await expectManualDisconnect(ctx, null, 'Board Probe')
        await ensureConnected(ctx.inspector, ctx.boardAId)
        return `connect=${refused} probe=${probe} next connect ok`
      } finally {
        await run(ctx, `${core}.cancelBoardProbe(${JSON.stringify(probeId)})`)
        applyControl({ type: 'scenario', name: 'reset' }, ctx.boardB)
      }
    },
  },
  {
    name: 'replay-stop',
    description: 'Stopping a replay stores no manual disconnect and leaves connects free',
    async run(ctx) {
      await ensureConnected(ctx.inspector, ctx.boardAId)
      await run(
        ctx,
        `const [fixture] = await ${core}.listBundledDebugFixtures();
         await ${core}.startDebugReplay(fixture.name, { loop: false });
         await ${core}.stopDebugReplay()`,
      )
      await expectStaysIdle(ctx, 'after the replay')
      await expectManualDisconnect(ctx, null, 'replay stop')
      await ensureConnected(ctx.inspector, ctx.boardAId)
      return 'nothing stored, next connect ok'
    },
  },
  {
    name: 'resume-after-kill',
    platform: 'ios',
    description:
      'Killed mid-session: launch makes no second session, an expired restore frees connects',
    async run(ctx) {
      try {
        await updateSetting(ctx, 'autoConnect', true)
        await ensureConnected(ctx.inspector, ctx.boardAId)
        await relaunch(ctx)
        await Bun.sleep(16_000)
        const { board } = await getLiveState(ctx.inspector)
        await ensureConnected(ctx.inspector, ctx.boardAId)
        await riderStop(ctx)
        return `after the restore window phase=${board.phase}, connect ok`
      } finally {
        await updateSetting(ctx, 'autoConnect', false)
      }
    },
  },
  {
    name: 'notification-actions',
    platform: 'android',
    description: 'Disconnect and Connect from the notification act as the rider',
    async run(ctx) {
      const device = android(ctx)
      await ensureConnected(ctx.inspector, ctx.boardAId)
      await device.tapNotificationAction('Disconnect')
      const stopped = await waitForPhase(ctx.inspector, ({ phase }) => phase === 'idle')
      assert(stopped.phase === 'idle', `Disconnect left the session ${stopped.phase}`)
      await expectManualDisconnect(ctx, ctx.boardAId, 'notification Disconnect')
      await device.tapNotificationAction('Connect')
      await expectConnected(ctx, ctx.boardAId, 'notification Connect')
      await expectManualDisconnect(ctx, null, 'notification Connect')
      return 'disconnect stored, connect cleared it'
    },
  },
  {
    name: 'auto-start',
    platform: 'android',
    description: 'A nearby Board wakes the closed app and connects, even with another one selected',
    run: (ctx) =>
      withCompanion(ctx, async (device, associationId) => {
        await ensureConnected(ctx.inspector, ctx.boardBId)
        await riderStop(ctx)
        ctx.boardA.setInRange(false)
        await selectOnly(ctx, ctx.boardAId)
        await device.killInBackground()

        const startedAt = Date.now()
        await device.companionAppeared(associationId)
        const linked = await waitForHubLink(ctx.boardB, 20_000)
        assert(linked, 'The Board that appeared never got a link from the closed app')
        const linkedMs = Date.now() - startedAt

        await ctx.relaunch()
        await expectConnected(ctx, ctx.boardBId, 'Auto start')
        const selected = await selectedBoardId(ctx)
        assert(selected === ctx.boardBId, `Auto start left ${selected} selected`)
        return `woke and linked in ${linkedMs} ms, Board selected`
      }),
  },
  {
    name: 'auto-start-refused',
    platform: 'android',
    description: 'Auto start skips a Board the rider disconnected and keeps the selection',
    run: (ctx) =>
      withCompanion(ctx, async (device, associationId) => {
        await selectOnly(ctx, ctx.boardAId)
        await ensureConnected(ctx.inspector, ctx.boardBId)
        await riderStop(ctx)
        await expectManualDisconnect(ctx, ctx.boardBId, 'rider stop')
        await device.killInBackground()

        await device.companionAppeared(associationId)
        assert(!(await waitForHubLink(ctx.boardB, 6_000)), 'Auto start connected a stopped Board')
        await ctx.relaunch()
        await expectStaysIdle(ctx, 'Auto start after a rider stop')
        return 'stayed disconnected'
      }),
  },
  {
    name: 'exit-restart-window',
    platform: 'android',
    description:
      'Exit and recents removal block Auto start, store nothing, and opening the app reconnects',
    run: (ctx) =>
      withCompanion(ctx, async (device, associationId) => {
        const exits = {
          Exit: () => device.tapNotificationAction('Exit'),
          'recents removal': () => device.removeFromRecents(),
        }
        await updateSetting(ctx, 'companionPresenceCooldownMinutes', 5)
        for (const [name, exit] of Object.entries(exits)) {
          await ensureConnected(ctx.inspector, ctx.boardBId)
          await exit()
          await Bun.sleep(1_500)
          assert(ctx.boardB.status().link !== 'linked', `${name} kept the Board linked`)
          await expectManualDisconnect(ctx, null, name)
          await device.companionAppeared(associationId)
          assert(
            !(await waitForHubLink(ctx.boardB, 5_000)),
            `Auto start ignored the ${name} window`,
          )
          await device.companionDisappeared(associationId)
          await ctx.relaunch()
          await expectConnected(ctx, ctx.boardBId, `opening the app after ${name}`)
        }
        return Object.keys(exits).join(', ')
      }),
  },
  {
    name: 'auto-start-add',
    platform: 'android',
    description: 'Adding a connected Board to Auto start stores no manual disconnect',
    run: (ctx) =>
      withCompanion(ctx, async () => {
        await ensureConnected(ctx.inspector, ctx.boardBId)
        await run(
          ctx,
          `await ${accessories}.addCompanionPresenceBoard(${JSON.stringify(ctx.boardBId)})`,
        )
        await expectManualDisconnect(ctx, null, 'adding to Auto start')
        await relaunch(ctx)
        await expectConnected(ctx, ctx.boardBId, 'launch after adding to Auto start')
        return 'nothing stored, launch connects'
      }),
  },
]
