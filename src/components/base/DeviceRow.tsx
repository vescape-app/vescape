import React from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { CaretRightIcon, type Icon } from 'phosphor-react-native'

import { SignalStrength } from '@/components/base/SignalStrength'
import { Text } from '@/components/base/Text'
import { theme, type ThemeColor } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'

interface Props {
  id: string
  icon: Icon
  accent?: ThemeColor
  name: string
  note?: string
  rssi: number
  onPress: () => void
}

export const DeviceRow = React.memo(function DeviceRow({
  id,
  icon: DeviceIcon,
  accent = theme.neutral.textSecondary,
  name,
  note,
  rssi,
  onPress,
}: Props) {
  const neutral = useResolvedNeutralColors()
  return (
    <Pressable
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: neutral.surface }]}
      onPress={onPress}
      testID={`device-row-${id}`}
      accessibilityRole="button"
      accessibilityLabel={note ? `${name}, ${note}` : name}
    >
      <View
        style={[styles.tile, { backgroundColor: neutral.surface, borderColor: neutral.border }]}
      >
        <DeviceIcon size={24} color={accent} weight="duotone" />
      </View>
      <View style={styles.info}>
        <Text style={styles.name} numberOfLines={1}>
          {name}
        </Text>
        {note ? (
          <Text style={styles.note} numberOfLines={1}>
            {note}
          </Text>
        ) : null}
        <SignalStrength rssi={rssi} />
      </View>
      <CaretRightIcon size={18} color={neutral.textMuted} weight="bold" />
    </Pressable>
  )
})

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 68,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  tile: {
    width: 42,
    height: 42,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  info: {
    flex: 1,
    gap: 2,
  },
  name: {
    color: theme.neutral.textPrimary,
    fontSize: 15,
    fontWeight: '700',
  },
  note: {
    color: theme.neutral.textSecondary,
    fontSize: 12,
    fontWeight: '500',
  },
})
