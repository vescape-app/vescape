import { expect, test } from 'bun:test'

import { findUiKitGrowth, countUiKitUses, lowerUiKitBaseline } from './check-ui-kit'

const count = (source: string) => countUiKitUses(source, 'src/example.tsx')

test('counts raw react-native pressables, including aliases and wrapped components', () => {
  expect(
    count(`import { Pressable, TouchableOpacity as Tap, type PressableProps } from 'react-native'
      const AnimatedPressable = Animated.createAnimatedComponent(Pressable)
      const a = <Pressable><Tap /></Pressable>`),
  ).toEqual({ pressable: 3 })
})

test('leaves the kit Touchable and other libraries alone', () => {
  expect(
    count(`import { Touchable } from '@/components/base/Touchable'
      import { Pressable } from 'react-native-gesture-handler'
      const a = <Touchable><Pressable /></Touchable>`),
  ).toEqual({})
})

test('counts literal font sizes but not computed ones', () => {
  expect(count(`const a = { fontSize: 12 }; const b = { fontSize: metrics.label }`)).toEqual({
    fontSize: 1,
  })
})

test('counts adaptive colors in static and themed styles, not fixed colors or render-time ones', () => {
  expect(
    count(`import { neutral as ink, theme } from '@/constants/theme'
      const styles = StyleSheet.create({
        a: { color: theme.neutral.textMuted, padding: theme.space.md },
        b: { color: theme.alpha(theme.palette.sky.color, 0.3), backgroundColor: ink.bg },
        c: { color: theme.palette.mono.white, borderColor: theme.palette.slate.border },
      })
      const useStyles = createThemedStyles((t) => ({
        a: { color: t.neutral.textMuted, borderColor: theme.neutral.border },
      }))
      const inline = <View style={{ color: theme.neutral.bg }} />`),
  ).toEqual({ staticColor: 4 })
})

test('reports growth and new files, and lets counts drop', () => {
  expect(
    findUiKitGrowth(
      { 'src/grown.tsx': { pressable: 2 }, 'src/new.tsx': { fontSize: 1 } },
      { 'src/grown.tsx': { pressable: 1 }, 'src/done.tsx': { staticColor: 3 } },
    ),
  ).toEqual([
    'src/grown.tsx: 2 raw react-native pressables (use Touchable, Button, IconButton or ListRow), allowed: 1',
    'src/new.tsx: 1 literal fontSize (use a Text variant), allowed: 0',
  ])
})

test('update lowers counts and never raises them', () => {
  expect(
    lowerUiKitBaseline(
      {
        'src/grown.tsx': { pressable: 5 },
        'src/less.tsx': { fontSize: 1 },
        'src/new.tsx': { pressable: 1 },
      },
      {
        'src/grown.tsx': { pressable: 1 },
        'src/less.tsx': { fontSize: 4 },
        'src/done.tsx': { fontSize: 2 },
      },
    ),
  ).toEqual({ 'src/grown.tsx': { pressable: 1 }, 'src/less.tsx': { fontSize: 1 } })
})
