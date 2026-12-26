import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { BroadcastIcon, CaretRightIcon, UserCircleIcon } from 'phosphor-react-native'

import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { theme } from '@/constants/theme'

export function FriendRow({
  nick,
  nationality,
  status,
  riding = false,
  onPress,
  trailing,
  testID,
  divided = false,
}: {
  nick: string
  nationality: string | null
  status?: string | null
  riding?: boolean
  onPress: () => void
  trailing?: ReactNode
  testID?: string
  divided?: boolean
}) {
  const neutral = useResolvedNeutralColors()
  const dotColor = riding ? theme.palette.rideTogether.color : neutral.textSecondary
  return (
    <View
      style={[
        styles.row,
        divided && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: neutral.border },
      ]}
      testID={testID}
    >
      <Touchable onPress={onPress} style={styles.identity}>
        <View accessible={false}>
          <UserCircleIcon size={32} color={neutral.textSecondary} weight="thin" />
          {status ? <View style={[styles.dot, { backgroundColor: dotColor }]} /> : null}
        </View>
        <Text variant="detail" weight="700" numberOfLines={1} style={styles.nick}>
          {nick}
          {nationality ? (
            <Text
              variant="caption"
              tone="secondary"
              style={styles.caption}
            >{`  ${nationality}`}</Text>
          ) : null}
        </Text>
        {status ? (
          <View style={styles.status}>
            {riding ? (
              <BroadcastIcon size={theme.iconSize.xs} color={theme.palette.green.color} />
            ) : null}
            <Text
              variant="caption"
              tone={riding ? 'green' : 'secondary'}
              numberOfLines={1}
              style={styles.caption}
            >
              {status}
            </Text>
          </View>
        ) : null}
        {riding ? <CaretRightIcon size={theme.iconSize.sm} color={neutral.textSecondary} /> : null}
      </Touchable>
      {trailing}
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 48 },
  identity: {
    flex: 1,
    minHeight: 48,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: theme.space.sm,
  },
  dot: {
    position: 'absolute',
    top: 1,
    left: 1,
    width: 8,
    height: 8,
    borderRadius: theme.radius.pill,
  },
  nick: { flex: 1, minWidth: 0 },
  status: { flexDirection: 'row', alignItems: 'center', gap: theme.space.xs, flexShrink: 1 },
  caption: { lineHeight: 17, flexShrink: 1 },
})
