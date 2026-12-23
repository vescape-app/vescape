import type { Icon } from 'phosphor-react-native'
import { Children, type ReactNode } from 'react'
import { ActivityIndicator, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Text } from '@/components/base/Text'
import { theme, type ThemeColor } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'

export const FLOATING_ACTION_CLEARANCE = 80
export const FLOATING_ACTION_STATUS_CLEARANCE = 120

export interface FloatingActionStatus {
  text: string
  detail?: string | null
  icon?: Icon
  loading?: boolean
  color: ThemeColor
}

export function floatingActionBottomInset(safeAreaBottom: number) {
  return Math.max(safeAreaBottom + 8, 16)
}

interface FloatingActionProps {
  children?: ReactNode
  status?: FloatingActionStatus
  testID?: string
}

export function FloatingAction({ children, status, testID }: FloatingActionProps) {
  const neutral = useResolvedNeutralColors()
  const insets = useSafeAreaInsets()
  const actions = Children.toArray(children)
  const fadeHeight = status ? 48 : 28

  return (
    <View
      pointerEvents="box-none"
      testID={testID}
      style={[
        styles.container,
        { paddingTop: fadeHeight, paddingBottom: floatingActionBottomInset(insets.bottom) },
      ]}
    >
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            experimental_backgroundImage: `linear-gradient(to bottom, ${theme.alpha(neutral.bg, 0)} 0px, ${theme.alpha(neutral.bg, 0.85)} ${fadeHeight}px, ${neutral.bg} 100%)`,
          },
        ]}
      />
      {status ? <StatusLine {...status} /> : null}
      {actions.length > 0 ? (
        <View style={styles.actions} pointerEvents="box-none">
          {actions.map((action, index) => (
            <View key={index} style={[styles.action, { backgroundColor: neutral.bg }]}>
              {action}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  )
}

function StatusLine({ text, detail, icon: StatusIcon, loading, color }: FloatingActionStatus) {
  return (
    <View style={styles.status} pointerEvents="none">
      <View style={styles.statusRow}>
        {loading ? (
          <ActivityIndicator size="small" color={color} />
        ) : StatusIcon ? (
          <StatusIcon size={16} color={color} weight="bold" />
        ) : null}
        <Text style={[styles.statusText, { color }]} numberOfLines={1}>
          {text}
        </Text>
      </View>
      {detail ? (
        <Text style={styles.statusDetail} numberOfLines={2}>
          {detail}
        </Text>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 16,
    alignItems: 'center',
    gap: 12,
  },
  status: {
    alignItems: 'center',
    maxWidth: '100%',
    gap: 2,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusText: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: '700',
  },
  statusDetail: {
    color: theme.neutral.textSecondary,
    fontSize: 12,
    textAlign: 'center',
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    maxWidth: '100%',
    gap: 10,
  },
  action: {
    maxWidth: '100%',
    borderRadius: 999,
  },
})
