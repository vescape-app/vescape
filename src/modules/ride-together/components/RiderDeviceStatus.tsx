import { StyleSheet, View } from 'react-native'
import { DeviceMobileIcon, PlugIcon } from 'phosphor-react-native'

import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'

export function RiderDeviceStatus({
  boardConnected,
  phoneBattery,
}: {
  boardConnected: boolean
  phoneBattery?: string
}) {
  if (boardConnected && phoneBattery == null) return null

  return (
    <View style={styles.row}>
      {!boardConnected ? (
        <View style={styles.item}>
          <PlugIcon size={16} color={theme.neutral.textSecondary} />
          <Text variant="hint" tone="secondary">
            No board connected
          </Text>
        </View>
      ) : null}
      {phoneBattery != null ? (
        <View style={styles.item}>
          <DeviceMobileIcon size={16} color={theme.palette.cyan.color} />
          <Text variant="hint" tone="secondary">
            Phone battery
          </Text>
          <Text variant="hint" weight="700">
            {phoneBattery}
          </Text>
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 16,
    rowGap: 6,
  },
  item: { flexDirection: 'row', alignItems: 'center', gap: 5 },
})
