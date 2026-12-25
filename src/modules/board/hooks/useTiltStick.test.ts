import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import type { TiltStickControl } from '@/modules/board/hooks/useTiltStick'

interface Touch {
  y: number
}
interface GestureHandlers {
  onTouchesDown: (
    event: { numberOfTouches: number; changedTouches: Touch[] },
    manager: { activate: () => void },
  ) => void
  onTouchesMove: (event: { changedTouches: Touch[] }) => void
  onFinalize: (event: null, completed: boolean) => void
}

const tripleHaptic = mock(() => {})
let handlers: GestureHandlers

mock.module('@/helpers/haptics', () => ({
  tripleHaptic,
  pressHaptic: () => {},
  strongHaptic: () => {},
}))
mock.module('react-native-gesture-handler', () => ({
  Gesture: {
    Pan: () => {
      const built: Record<string, unknown> = {}
      const pan: unknown = new Proxy(built, {
        get: (_target, name: string) => (argument: unknown) => {
          built[name] = argument
          handlers = built as unknown as GestureHandlers
          return pan
        },
      })
      return pan
    },
  },
}))
mock.module('react-native-reanimated', () => ({
  makeMutable: <T>(value: T) => ({ value }),
  useSharedValue: () => ({ set: () => {} }),
  withSpring: (value: number) => value,
}))
mock.module('react-native-worklets', () => ({
  scheduleOnUI: <Args extends unknown[]>(fn: (...args: Args) => unknown, ...args: Args) =>
    fn(...args),
  scheduleOnRN: <Args extends unknown[]>(fn: (...args: Args) => unknown, ...args: Args) =>
    fn(...args),
}))

const { useTiltStick } = await import('@/modules/board/hooks/useTiltStick')
const { useBoardConfigValuesStore } = await import('@/modules/board/store/boardConfigValuesStore')

const FULL_PX = 96
const FRAME_MS = 50
const DEADBAND = 0.12

const node = { nodeType: 1, addEventListener: () => {}, removeEventListener: () => {} }
const container = {
  ...node,
  tagName: 'DIV',
  ownerDocument: { ...node, nodeType: 9, defaultView: { HTMLIFrameElement: class {} } },
} as unknown as HTMLElement

const globals = globalThis as Record<string, unknown>
const overridden = [
  'window',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'IS_REACT_ACT_ENVIRONMENT',
]
const originals = overridden.map((name) => [name, globals[name]] as const)

const lockRemoteTilt = mock(async (_value: number) => true)
const stopRemoteTilt = mock(async () => true)
const onTouchActiveChange = mock((_active: boolean) => {})
const control: TiltStickControl = {
  boardConnected: true,
  canCommand: true,
  readState: async () => ({ phase: 'locked', value: nativeValue }),
  lockRemoteTilt,
  stopRemoteTilt,
}

let nativeValue = 128
let frame: ((now: number) => void) | null = null
let stick: ReturnType<typeof useTiltStick>
let root: Root | null = null

function Harness() {
  stick = useTiltStick({ control, deadzonePx: 10, fullPx: FULL_PX, onTouchActiveChange })
  return null
}

async function mount(value: number) {
  nativeValue = value
  root = createRoot(container)
  await act(async () => root?.render(createElement(Harness)))
}

async function unmount() {
  await act(async () => root?.unmount())
  root = null
}

const touchDown = () =>
  act(async () =>
    handlers.onTouchesDown(
      { numberOfTouches: 1, changedTouches: [{ y: 0 }] },
      { activate: () => {} },
    ),
  )
const touchUp = () => act(async () => handlers.onFinalize(null, true))
const tap = async () => {
  await touchDown()
  await touchUp()
}

async function dragUntil(reached: () => boolean) {
  await touchDown()
  await act(async () => handlers.onTouchesMove({ changedTouches: [{ y: -FULL_PX }] }))
  let now = performance.now()
  for (let count = 0; count < 1_000 && !reached(); count += 1) {
    now += FRAME_MS
    await act(async () => frame?.(now))
  }
  expect(reached()).toBe(true)
}

beforeEach(() => {
  globals.window = globalThis
  globals.IS_REACT_ACT_ENVIRONMENT = true
  globals.requestAnimationFrame = (callback: (now: number) => void) => {
    frame = callback
    return 1
  }
  globals.cancelAnimationFrame = () => {
    frame = null
  }
  useBoardConfigValuesStore.setState({
    values: { boardId: null, values: { inputtilt_deadband: DEADBAND } } as never,
  })
  for (const spy of [tripleHaptic, lockRemoteTilt, stopRemoteTilt, onTouchActiveChange])
    spy.mockClear()
})

afterEach(async () => {
  if (root) await unmount()
  useBoardConfigValuesStore.setState({ values: null })
  for (const [name, value] of originals) {
    if (value === undefined) delete globals[name]
    else globals[name] = value
  }
})

test('letting go inside the deadband returns to neutral instead of locking', async () => {
  await mount(128)
  await dragUntil(() => stick.shownPercent > 5)
  lockRemoteTilt.mockClear()
  await touchUp()

  expect(stopRemoteTilt).toHaveBeenCalledTimes(1)
  expect(lockRemoteTilt).not.toHaveBeenCalled()
  expect(stick.shownPercent).toBe(0)
})

test('letting go past the deadband keeps the tilt', async () => {
  await mount(128)
  await dragUntil(() => stick.shownPercent > 20)
  await touchUp()

  expect(stopRemoteTilt).not.toHaveBeenCalled()
  expect(lockRemoteTilt).toHaveBeenCalled()
  expect(stick.shownPercent).toBeGreaterThan(20)
})

test('a double-tap resets a tilt but does nothing inside the deadband', async () => {
  await mount(136)
  await tap()
  await tap()
  expect(stopRemoteTilt).not.toHaveBeenCalled()
  expect(tripleHaptic).not.toHaveBeenCalled()
  expect(stick.armed).toBe(false)
  await unmount()

  await mount(200)
  await tap()
  expect(stick.armed).toBe(true)
  await tap()
  expect(stopRemoteTilt).toHaveBeenCalledTimes(1)
  expect(tripleHaptic).toHaveBeenCalledTimes(1)
})

test('unmounting mid-touch reports the touch as over exactly once', async () => {
  await mount(128)
  await touchDown()
  await unmount()
  expect(onTouchActiveChange.mock.calls).toEqual([[true], [false]])

  await act(async () => handlers.onFinalize(null, false))
  expect(onTouchActiveChange.mock.calls).toEqual([[true], [false]])
})
