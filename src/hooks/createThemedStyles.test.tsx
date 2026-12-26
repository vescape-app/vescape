import { afterEach, expect, expectTypeOf, mock, test } from 'bun:test'
import { PassThrough } from 'node:stream'
import { render, Text } from 'ink'

import { reactNativeStub } from '../../testSetup'
import { accentColors, neutralColors } from '@/constants/theme'
import { useThemeStore } from '@/hooks/useTheme'

mock.module('react-native', () => ({
  ...reactNativeStub,
  StyleSheet: { create: <T,>(styles: T) => styles },
}))

const { createThemedStyles } = await import('@/hooks/createThemedStyles')

async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 15))
}

afterEach(() => {
  useThemeStore.getState().setResolution('dark', 0)
})

test('misspelled style keys fail type checking and literals keep their types', () => {
  // @ts-expect-error backgroundColour is not a style key
  createThemedStyles((t) => ({ card: { flex: 1, backgroundColour: t.neutral.surface } }))
  const useStyles = createThemedStyles(() => ({
    row: { flexDirection: 'row' },
    label: { fontWeight: '700' },
  }))
  expectTypeOf(useStyles).returns.toExtend<{
    row: { flexDirection: 'row' }
    label: { fontWeight: '700' }
  }>()
})

test('mounted styles follow the appearance as plain colors and each sheet builds once', async () => {
  useThemeStore.getState().setResolution('light', 0)
  let builds = 0
  const useStyles = createThemedStyles((t) => {
    builds += 1
    return {
      card: { backgroundColor: t.neutral.surface, borderColor: t.alpha(t.palette.sky.color, 0.4) },
      name: { color: t.palette.sky.text },
    }
  })
  expect(builds).toBe(0)

  const seen: ReturnType<typeof useStyles>[] = []
  function Probe() {
    seen.push(useStyles())
    return <Text>probe</Text>
  }
  const { unmount } = render(
    <>
      <Probe />
      <Probe />
    </>,
    { stdout: new PassThrough() as unknown as NodeJS.WriteStream },
  )
  await flush()
  expect(builds).toBe(1)
  expect(seen[1]).toBe(seen[0])
  expect(seen[0].card.backgroundColor).toBe(neutralColors.light.surface)
  expect(seen[0].name.color).toBe(accentColors.light.sky.text)

  useThemeStore.getState().setResolution('dark', 0)
  await flush()
  expect(seen.at(-1)?.card.backgroundColor).toBe(neutralColors.dark.surface)
  expect(seen.at(-1)?.name.color).toBe(accentColors.dark.sky.text)

  useThemeStore.getState().setResolution('light', 0)
  await flush()
  expect(seen.at(-1)).toBe(seen[0])
  expect(builds).toBe(2)
  unmount()
})
