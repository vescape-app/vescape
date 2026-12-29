import { StyleSheet, View } from 'react-native'

import { Text } from '@/components/base/Text'

interface HistoryRideLabelProps {
  title: string
  subtitle: string
  details?: string
  compact?: boolean
  fill?: boolean
}

export function HistoryRideLabel({
  title,
  subtitle,
  details,
  compact = false,
  fill = true,
}: HistoryRideLabelProps) {
  return (
    <View
      style={[styles.content, !fill && styles.contentIntrinsic, compact && styles.contentCompact]}
    >
      <Text variant={compact ? 'hint' : 'label'} weight={compact ? '800' : '700'} numberOfLines={1}>
        {title}
      </Text>
      <Text variant={compact ? 'micro' : 'hint'} tone="secondary" numberOfLines={1}>
        {subtitle}
      </Text>
      {details ? (
        <Text variant="caption" tone="secondary" numberOfLines={1}>
          {details}
        </Text>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  content: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  contentCompact: {
    gap: 1,
  },
  contentIntrinsic: {
    flex: 0,
  },
})
