import { Pressable, StyleSheet, View } from 'react-native'

import { SkeletonLine, SkeletonPulse } from '@/components/base/Skeleton'
import { Text } from '@/components/base/Text'
import { theme, type ThemeColor } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { RouteSparkline } from '@/modules/history/components/RouteSparkline'
import type { RoutePoint } from '@/modules/history/lib/routePreview'
import { RideWeatherLabel } from '@/modules/history/components/RideWeatherLabel'
import type { RideWeather } from 'vescape-core'

const CARD_WIDTH = 172
const CARD_PADDING = 8
const PREVIEW_HEIGHT = 88
const TITLE_LINE = 18
const META_LINE = 15

interface RidePreviewCardProps {
  title: string
  date: string
  subtitle: string
  routePoints: RoutePoint[]
  color: ThemeColor
  onPress: () => void
  testID?: string
  map?: boolean
  weather?: RideWeather | null
  recording?: boolean
}

export function RidePreviewCard({
  title,
  date,
  subtitle,
  routePoints,
  color,
  onPress,
  testID,
  map = true,
  weather = null,
  recording = false,
}: RidePreviewCardProps) {
  const neutral = useResolvedNeutralColors()

  return (
    <Pressable
      testID={testID}
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: pressed ? neutral.surface : neutral.surfaceDeep,
          borderColor: neutral.border,
        },
      ]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={recording ? `${title}, ${date}, recording` : `${title}, ${date}`}
    >
      <View style={styles.preview}>
        <RouteSparkline
          points={routePoints}
          width={CARD_WIDTH - 2}
          height={PREVIEW_HEIGHT}
          color={color}
          map={map}
          style={styles.previewImage}
        />
        {recording && <View pointerEvents="none" style={styles.recordingDot} />}
      </View>
      <View style={styles.details}>
        <Text style={[styles.title, { color: neutral.textPrimary }]} numberOfLines={1}>
          {title}
        </Text>
        <View style={styles.dateRow}>
          <Text style={[styles.date, { color: neutral.textSecondary }]} numberOfLines={1}>
            {weather ? `${date} ·` : date}
          </Text>
          {weather ? <RideWeatherLabel weather={weather} color={neutral.textSecondary} /> : null}
        </View>
        <Text style={[styles.subtitle, { color: neutral.textSecondary }]} numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
    </Pressable>
  )
}

interface RidePreviewCardSkeletonProps {
  index?: number
}

export function RidePreviewCardSkeleton({ index = 0 }: RidePreviewCardSkeletonProps) {
  const neutral = useResolvedNeutralColors()
  return (
    <View
      style={[styles.card, { backgroundColor: neutral.surfaceDeep, borderColor: neutral.border }]}
    >
      <SkeletonPulse index={index}>
        <View style={[styles.preview, { height: PREVIEW_HEIGHT }]} />
        <View style={styles.details}>
          <SkeletonLine lineHeight={TITLE_LINE} width="70%" />
          <SkeletonLine lineHeight={META_LINE} width="55%" />
          <SkeletonLine lineHeight={META_LINE} width="40%" />
        </View>
      </SkeletonPulse>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    width: CARD_WIDTH,
    borderWidth: 1,
    borderRadius: 18,
    overflow: 'hidden',
  },
  preview: {
    overflow: 'hidden',
    backgroundColor: theme.control.background,
  },
  previewImage: {
    borderRadius: 0,
  },
  recordingDot: {
    position: 'absolute',
    top: 10,
    right: 10,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: theme.status.error.color,
  },
  details: {
    padding: CARD_PADDING,
    gap: 4,
  },
  title: {
    fontSize: 14,
    fontWeight: '700',
    lineHeight: TITLE_LINE,
    fontVariant: ['tabular-nums'],
  },
  dateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  date: {
    flexShrink: 1,
    fontSize: 11,
    lineHeight: META_LINE,
  },
  subtitle: {
    fontSize: 11,
    lineHeight: META_LINE,
  },
})
