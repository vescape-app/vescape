import { StyleSheet } from 'react-native'

import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'

export function SignalStrength({ rssi }: { rssi: number }) {
  const color =
    rssi > -60
      ? theme.palette.green.text
      : rssi > -75
        ? theme.palette.yellow.color
        : theme.status.error.text

  return <Text style={[styles.rssi, { color }]}>{rssi} dBm</Text>
}

const styles = StyleSheet.create({
  rssi: {
    fontSize: 12,
    fontFamily: 'monospace',
  },
})
