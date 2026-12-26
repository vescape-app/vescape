import { StyleSheet, View } from 'react-native'

import { Text } from '@/components/base/Text'
import { useSurfaceColors } from '@/components/controls/surface'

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
  const surface = useSurfaceColors()
  return (
    <View
      style={[styles.content, !fill && styles.contentIntrinsic, compact && styles.contentCompact]}
    >
      <Text
        style={[styles.title, compact && styles.titleCompact, { color: surface.text }]}
        numberOfLines={1}
      >
        {title}
      </Text>
      <Text
        style={[styles.subtitle, compact && styles.subtitleCompact, { color: surface.textMuted }]}
        numberOfLines={1}
      >
        {subtitle}
      </Text>
      {details ? (
        <Text style={[styles.details, { color: surface.textMuted }]} numberOfLines={1}>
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
  title: {
    fontSize: 15,
    fontWeight: '700',
  },
  titleCompact: {
    fontSize: 12,
    fontWeight: '800',
  },
  subtitle: {
    fontSize: 12,
    fontWeight: '500',
  },
  subtitleCompact: {
    fontSize: 9,
    fontWeight: '600',
  },
  details: {
    fontSize: 11,
    fontWeight: '500',
  },
})
