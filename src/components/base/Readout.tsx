import { StyleSheet, View } from 'react-native'

import { Text } from '@/components/base/Text'
import type { ThemeColor } from '@/constants/theme'

export interface ReadoutValue {
  value: string
  caption?: string
}

interface ReadoutProps extends ReadoutValue {
  color: ThemeColor
  align?: 'center' | 'right'
  maxWidth?: number
}

export function Readout({ value, caption, color, align = 'center', maxWidth }: ReadoutProps) {
  return (
    <View pointerEvents="none" style={{ maxWidth }}>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        style={[styles.value, { color, textAlign: align }]}
      >
        {value}
      </Text>
      {caption ? (
        <Text numberOfLines={1} style={[styles.caption, { color, textAlign: align }]}>
          {caption}
        </Text>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  value: {
    fontFamily: 'monospace',
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '700',
  },
  caption: {
    fontFamily: 'monospace',
    fontSize: 10,
    lineHeight: 12,
    fontWeight: '600',
  },
})
