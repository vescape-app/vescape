import { StyleSheet, View } from 'react-native'

import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import { speedFromKmh, speedToKmh, speedUnit, type DistanceUnit } from '@/helpers/units'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { TuneDial } from '@/modules/tune/components/TuneDial'

const DIAL_RANGE: Record<DistanceUnit, { min: number; max: number }> = {
  km: { min: 10, max: 110 },
  mi: { min: 10, max: 70 },
}

export function BoardTopSpeedDial({
  value,
  onChange,
}: {
  value: number
  onChange: (kmh: number) => void
}) {
  const { distanceUnit } = useUserPreferences()
  const { min, max } = DIAL_RANGE[distanceUnit]

  return (
    <View style={styles.container}>
      <Text style={styles.label}>BOARD TOP SPEED</Text>
      <TuneDial
        value={speedFromKmh(value, distanceUnit)}
        min={min}
        max={max}
        step={1}
        displayDecimals={0}
        unit={speedUnit(distanceUnit)}
        valueChangeMode="live"
        onValueChange={(next) => onChange(speedToKmh(next, distanceUnit))}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  container: { gap: 8, paddingTop: 8 },
  label: {
    color: theme.neutral.textMuted,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.5,
    textAlign: 'center',
  },
})
