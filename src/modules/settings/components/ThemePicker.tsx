import { StyleSheet, View } from 'react-native'

import { PillSelector, PillSelectorItem } from '@/components/controls/PillSelector'
import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import { formatClock } from '@/helpers/time'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { THEME_OPTIONS } from '@/modules/settings/lib/themeOptions'
import { useSunThemeClock } from '@/modules/settings/hooks/useSunThemeClock'
import {
  isUsableThemeCoordinate,
  nextSunThemeSwitch,
  type ResolvedTheme,
  type ThemeCoordinate,
} from '@/modules/settings/lib/themeMode'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'

function upcomingSunSwitches(
  now: Date,
  coordinate: ThemeCoordinate,
): { at: Date; to: ResolvedTheme }[] {
  if (!isUsableThemeCoordinate(coordinate)) return []
  const first = nextSunThemeSwitch(now, coordinate)
  if (!first) return []
  const second = nextSunThemeSwitch(first.at, coordinate)
  return second ? [first, second] : [first]
}

export function ThemePicker() {
  const { timeFormat } = useUserPreferences()
  const mode = useSettingsStore((s) => s.themeMode)
  const setSetting = useSettingsStore((s) => s.set)
  const { coordinate, now } = useSunThemeClock()
  const switches = mode === 'sun' ? upcomingSunSwitches(now, coordinate) : []

  return (
    <View style={styles.container}>
      <PillSelector
        size="lg"
        activeId={mode}
        contained
        fitContent
        variant="lightTabs"
        style={styles.tabs}
      >
        {THEME_OPTIONS.map((option) => (
          <PillSelectorItem
            activeWidth={104}
            inactiveWidth={44}
            key={option.mode}
            id={option.mode}
            label={option.mode === 'sun' ? 'Sun' : option.label}
            icon={option.Icon}
            color={option.hue}
            onPress={() => void setSetting('themeMode', option.mode)}
          />
        ))}
      </PillSelector>
      {switches.length > 0 ? (
        <View style={styles.switches}>
          {switches.map(({ at, to }) => {
            const option = THEME_OPTIONS.find((o) => o.mode === to)!
            return (
              <View key={to} style={styles.switch}>
                <option.Icon size={16} color={option.hue.color} weight="duotone" />
                <Text style={styles.hintText}>{option.label} at</Text>
                <Text style={[styles.hintText, styles.hintTime]}>
                  {formatClock(at.getTime(), false, timeFormat)}
                </Text>
              </View>
            )
          })}
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    gap: 8,
  },
  tabs: { maxWidth: '100%' },
  switches: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    columnGap: 16,
    rowGap: 4,
  },
  switch: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  hintText: { color: theme.neutral.textMuted, fontSize: 12, textAlign: 'center' },
  hintTime: { color: theme.neutral.textPrimary, fontWeight: '600' },
})
