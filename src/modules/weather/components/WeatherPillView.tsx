import { ArrowDownIcon, ArrowUpIcon, DropIcon, SunHorizonIcon } from 'phosphor-react-native'
import { View } from 'react-native'
import type { WeatherIconSlug } from 'vescape-core'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'

import { WeatherIcon } from '@/modules/weather/components/WeatherIcon'
import { WeatherStat } from '@/modules/weather/components/WeatherStat'
import { interaction, theme } from '@/constants/theme'
import { formatTimeOfDay } from '@/helpers/time'
import { temperatureFromC } from '@/helpers/units'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { weatherIconColor } from '@/modules/weather/lib/weather'

interface WeatherPillProps {
  icon: WeatherIconSlug
  temperatureC: number
  label: string
  precipProbability?: number | null
  sunriseMinuteOfDay?: number | null
  sunsetMinuteOfDay?: number | null
  expanded?: boolean
  onPress?: () => void
}

export function WeatherPill({
  icon,
  temperatureC,
  label,
  precipProbability,
  sunriseMinuteOfDay,
  sunsetMinuteOfDay,
  expanded,
  onPress,
}: WeatherPillProps) {
  const styles = useStyles()
  const { timeFormat, temperatureUnit } = useUserPreferences()
  const iconColor = weatherIconColor(icon)
  const displayTemp = Math.round(temperatureFromC(temperatureC, temperatureUnit))

  if (expanded) {
    return (
      <View style={styles.expanded}>
        <WeatherIcon icon={icon} size={28} color={iconColor} weight="duotone" />
        <View style={styles.expandedDetails}>
          <View style={styles.expandedText}>
            <Text variant="title" style={styles.expandedTemp}>
              {displayTemp}°
            </Text>
            <Text variant="hint" tone="secondary">
              {label}
            </Text>
          </View>
          {sunriseMinuteOfDay != null && sunsetMinuteOfDay != null && (
            <View style={styles.sunTimes}>
              <View style={styles.sunTime}>
                <SunHorizonIcon size={14} color={theme.weather.sun} weight="duotone" />
                <ArrowUpIcon size={10} color={theme.weather.sun} weight="bold" />
                <Text variant="caption" tone="muted" weight="600">
                  {formatTimeOfDay(sunriseMinuteOfDay, timeFormat)}
                </Text>
              </View>
              <View style={styles.sunTime}>
                <SunHorizonIcon size={14} color={theme.weather.moonPartly} weight="duotone" />
                <ArrowDownIcon size={10} color={theme.weather.moonPartly} weight="bold" />
                <Text variant="caption" tone="muted" weight="600">
                  {formatTimeOfDay(sunsetMinuteOfDay, timeFormat)}
                </Text>
              </View>
            </View>
          )}
        </View>
        {precipProbability != null && precipProbability > 0 && (
          <View style={styles.precipRow}>
            <DropIcon size={14} color={theme.palette.sky.color} weight="duotone" />
            <Text variant="detail" tone="sky" weight="600">
              {precipProbability}%
            </Text>
          </View>
        )}
      </View>
    )
  }

  return (
    <Touchable
      feedback="none"
      style={styles.pill}
      onPress={onPress}
      android_ripple={interaction.rippleBorderless}
    >
      <WeatherStat
        icon={icon}
        temperatureC={temperatureC}
        precipProbability={precipProbability}
        size="md"
        iconColor={iconColor}
      />
    </Touchable>
  )
}

const useStyles = createThemedStyles((t) => ({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: t.alpha(t.neutral.surfaceDeep, 0.6),
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: t.alpha(t.neutral.textSecondary, 0.3),
  },
  expanded: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 4,
    paddingVertical: 4,
  },
  expandedText: {
    gap: 1,
  },
  expandedDetails: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  expandedTemp: {
    fontSize: 22,
  },
  sunTimes: {
    gap: 3,
  },
  sunTime: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  precipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginLeft: 8,
  },
}))
