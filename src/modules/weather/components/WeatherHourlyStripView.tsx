import { ScrollView, StyleSheet, View } from 'react-native'
import type { WeatherHour } from 'vescape-core'
import { Text } from '@/components/base/Text'

import { WeatherIcon } from '@/modules/weather/components/WeatherIcon'
import { formatTimeOfDay } from '@/helpers/time'
import { temperatureFromC } from '@/helpers/units'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { weatherIconColor } from '@/modules/weather/lib/weather'

function HourItem({ item }: { item: WeatherHour }) {
  const { timeFormat, temperatureUnit } = useUserPreferences()
  const displayTemp = Math.round(temperatureFromC(item.temperatureC, temperatureUnit))
  return (
    <View style={styles.item}>
      <Text variant="caption" tone="secondary" weight="600">
        {formatTimeOfDay(item.minuteOfDay, timeFormat)}
      </Text>
      <WeatherIcon
        icon={item.icon}
        size={20}
        color={weatherIconColor(item.icon)}
        weight="duotone"
      />
      <Text variant="detail" weight="600">
        {displayTemp}°
      </Text>
      {item.precipitationProbability > 0 && (
        <Text variant="micro" tone="sky">
          {item.precipitationProbability}%
        </Text>
      )}
    </View>
  )
}

export function WeatherHourlyStrip({ hours }: { hours: WeatherHour[] }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.scroll}
      style={styles.container}
    >
      {hours.map((item) => (
        <HourItem key={item.minuteOfDay} item={item} />
      ))}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 0,
  },
  scroll: {
    paddingHorizontal: 16,
    gap: 4,
  },
  item: {
    alignItems: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
})
