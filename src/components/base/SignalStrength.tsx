import { StyleSheet, View } from 'react-native'
import {
  CellSignalFullIcon,
  CellSignalLowIcon,
  CellSignalMediumIcon,
  type Icon,
} from 'phosphor-react-native'

import { Text } from '@/components/base/Text'
import { theme, type ThemeColor } from '@/constants/theme'
import { signalBand, type SignalBand } from '@/helpers/signal'

export const SIGNAL_LOOK: Record<
  SignalBand,
  { label: string; icon: Icon; color: ThemeColor; text: ThemeColor }
> = {
  strong: {
    label: 'Strong signal',
    icon: CellSignalFullIcon,
    color: theme.palette.green.color,
    text: theme.palette.green.text,
  },
  good: {
    label: 'Good signal',
    icon: CellSignalMediumIcon,
    color: theme.palette.yellow.color,
    text: theme.palette.yellow.text,
  },
  weak: {
    label: 'Weak signal',
    icon: CellSignalLowIcon,
    color: theme.palette.red.light,
    text: theme.palette.red.text,
  },
}

export function SignalStrength({ rssi }: { rssi: number }) {
  const { label, icon: SignalIcon, color, text } = SIGNAL_LOOK[signalBand(rssi)]

  return (
    <View style={styles.signal}>
      <SignalIcon size={16} color={color} weight="duotone" />
      <Text style={[styles.label, { color: text }]}>{label}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  signal: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
  },
})
