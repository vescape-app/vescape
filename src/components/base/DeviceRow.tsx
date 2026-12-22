import React from 'react'
import { Pressable, View, StyleSheet } from 'react-native'
import { SignalStrength } from '@/components/base/SignalStrength'
import { Text } from '@/components/base/Text'
import { theme, interaction } from '@/constants/theme'

interface Props {
  id: string
  name: string
  rssi: number
  onPress: () => void
}

export const DeviceRow = React.memo(function DeviceRow({ id, name, rssi, onPress }: Props) {
  return (
    <Pressable
      style={({ pressed }) => [styles.row, pressed && { opacity: interaction.pressedOpacity }]}
      android_ripple={interaction.ripple}
      onPress={onPress}
      testID={`device-row-${id}`}
      accessibilityLabel={name}
    >
      <View style={styles.info}>
        <Text style={styles.name}>{name}</Text>
        <Text style={styles.id}>{id}</Text>
        <SignalStrength rssi={rssi} />
      </View>
      <Text style={styles.chevron}>›</Text>
    </Pressable>
  )
})

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 16,
    backgroundColor: theme.control.background,
    borderWidth: 1,
    borderColor: theme.control.border,
    borderRadius: 10,
    marginBottom: 8,
  },
  info: {
    flex: 1,
    gap: 2,
  },
  name: {
    color: theme.control.text,
    fontSize: 16,
    fontWeight: '600',
  },
  id: {
    color: theme.control.textMuted,
    fontSize: 12,
    fontFamily: 'monospace',
  },
  chevron: {
    color: theme.control.textMuted,
    fontSize: 22,
    fontWeight: '300',
  },
})
