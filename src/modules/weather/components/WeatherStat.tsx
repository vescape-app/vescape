import { DropIcon } from 'phosphor-react-native'
import { StyleSheet, View } from 'react-native'
import type { WeatherIconSlug } from 'vescape-core'
import { Text } from '@/components/base/Text'

import { WeatherIcon } from '@/modules/weather/components/WeatherIcon'
import { theme, type ThemeColor } from '@/constants/theme'
import type { TextVariant } from '@/constants/typography'
import { temperatureFromC } from '@/helpers/units'
import { useUserPreferences } from '@/hooks/useUserPreferences'

type WeatherStatSize = 'sm' | 'md'

interface WeatherStatProps {
  icon: WeatherIconSlug
  temperatureC: number
  precipProbability?: number | null
  size?: WeatherStatSize
  iconColor?: ThemeColor
}

const SIZES: Record<WeatherStatSize, { icon: number; temp: TextVariant; drop: number }> = {
  sm: { icon: 13, temp: 'caption', drop: 11 },
  md: { icon: 16, temp: 'detail', drop: 12 },
}

export function WeatherStat({
  icon,
  temperatureC,
  precipProbability,
  size = 'sm',
  iconColor = theme.neutral.textSecondary,
}: WeatherStatProps) {
  const { temperatureUnit } = useUserPreferences()
  const dims = SIZES[size]
  const displayTemp = Math.round(temperatureFromC(temperatureC, temperatureUnit))

  return (
    <View style={styles.row}>
      <WeatherIcon icon={icon} size={dims.icon} color={iconColor} weight="duotone" />
      <Text variant={dims.temp} tone={size === 'md' ? 'primary' : 'secondary'} weight="600">
        {displayTemp}°
      </Text>
      {precipProbability != null && precipProbability > 0 && (
        <>
          <DropIcon size={dims.drop} color={theme.palette.sky.color} weight="duotone" />
          <Text variant="caption" tone="sky" weight="600">
            {precipProbability}%
          </Text>
        </>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
})
