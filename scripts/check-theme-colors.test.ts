import { expect, test } from 'bun:test'

import { checkThemeColors, checkSourceThemeColors } from './check-theme-colors'

test('rejects a static adaptive divider and a new fixed dark surface', () => {
  const source = `const styles = StyleSheet.create({
    divider: { backgroundColor: theme.alpha(theme.neutral.border, 0.6) },
    card: { backgroundColor: theme.palette.slate.surface },
  })`

  expect(checkThemeColors(source, 'src/example.tsx')).toEqual([
    'src/example.tsx:2: resolve neutral.border during render before applying alpha',
    'src/example.tsx: fixed theme.palette.slate uses: 1, approved: 0',
  ])
})

test('allows a color computed for the current render', () => {
  const source = `function Divider() {
    const neutral = useResolvedNeutralColors()
    return <View style={{ backgroundColor: theme.alpha(neutral.border, 0.6) }} />
  }`
  expect(checkThemeColors(source, 'src/example.tsx')).toEqual([])
})

test('rejects raw color strings outside the palette and fixed map-style data', () => {
  expect(checkThemeColors("const border = '#334155'", 'src/components/Border.tsx')).toEqual([
    'src/components/Border.tsx:1: define colors in theme.ts or use a reviewed fixed map-style token',
  ])
  expect(checkThemeColors("const border = 'rgba(0,0,0,0.6)'", 'src/components/Border.tsx')).toEqual(
    [
      'src/components/Border.tsx:1: define colors in theme.ts or use a reviewed fixed map-style token',
    ],
  )
  expect(checkThemeColors("const border = '#334155'", 'src/constants/theme.ts')).toEqual([])
  expect(
    checkThemeColors("const border = '#334155'", 'src/modules/map/constants/oneDarkBaseLayers.ts'),
  ).toEqual([])
})

test('rejects control foregrounds in a file that paints no control surface', () => {
  const message =
    'control foreground without a control surface; use theme.neutral or review the parent surface'
  const check = (source: string) => checkThemeColors(source, 'src/example.tsx')

  expect(check('const color = theme.control.text')).toEqual([`src/example.tsx:1: ${message}`])
  expect(check('const control = useResolvedControlColors()\nconst color = control.icon')).toEqual([
    `src/example.tsx:2: ${message}`,
  ])
  expect(check('const color = useColoredActionForeground(accent)')).toEqual([
    `src/example.tsx:1: ${message}`,
  ])
})

test('allows control foregrounds next to the control surface they sit on', () => {
  for (const surface of [
    '{ backgroundColor: theme.control.background }',
    '{ ...widgetSurface }',
    'useColoredAction(accent)',
  ]) {
    const source = `const surface = ${surface}\nconst color = theme.control.text`
    expect(checkThemeColors(source, 'src/example.tsx')).toEqual([])
  }
})

test('reports a reviewed control surface entry that is no longer needed', () => {
  const filename = 'src/components/forms/SearchInput.tsx'
  expect(checkThemeColors('const color = theme.neutral.textPrimary', filename)).toEqual([
    `${filename}: remove the stale reviewed control surface entry`,
  ])
})

test('current source uses palette colors except reviewed fixed map styles', () => {
  expect(checkSourceThemeColors()).toEqual([])
})
