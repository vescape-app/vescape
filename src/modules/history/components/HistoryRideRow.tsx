import type { Ref } from 'react'
import { View } from 'react-native'
import { CaretRightIcon, CheckSquareIcon, SquareIcon } from 'phosphor-react-native'

import { Touchable } from '@/components/base/Touchable'
import { theme, type ThemeColor } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { HistoryRideLabel } from '@/modules/history/components/HistoryRideLabel'
import { RouteSparkline } from '@/modules/history/components/RouteSparkline'
import { HISTORY_RIDE_ROW_HEIGHT } from '@/modules/history/lib/historyList'
import type { RoutePoint } from '@/modules/history/lib/routePreview'
import { RideWeatherLabel } from '@/modules/history/components/RideWeatherLabel'
import type { RideWeather } from 'vescape-core'

const PREVIEW_WIDTH = 86
const ROW_HEIGHT = HISTORY_RIDE_ROW_HEIGHT

interface HistoryRideRowProps {
  ref?: Ref<View>
  title: string
  subtitle: string
  details?: string
  routePoints: RoutePoint[]
  selected?: boolean
  accent?: ThemeColor
  onPress: () => void
  onLongPress?: () => void
  checked?: boolean
  testID?: string
  weather?: RideWeather | null
}

export function HistoryRideRow({
  ref,
  title,
  subtitle,
  details,
  routePoints,
  selected = false,
  accent,
  onPress,
  onLongPress,
  checked,
  testID,
  weather = null,
}: HistoryRideRowProps) {
  const styles = useStyles()
  return (
    <Touchable
      ref={ref}
      testID={testID}
      accessibilityRole={checked === undefined ? 'button' : 'checkbox'}
      selected={checked === undefined ? selected : undefined}
      checked={checked}
      accessibilityLabel={title}
      feedback="row"
      style={[styles.row, selected && styles.rowSelected]}
      onPress={onPress}
      onLongPress={onLongPress}
    >
      <View style={styles.preview}>
        <RouteSparkline
          points={routePoints}
          width={PREVIEW_WIDTH}
          height={ROW_HEIGHT - 2}
          color={selected ? theme.palette.sky.color : (accent ?? theme.palette.purple.color)}
          endpoints
          style={styles.previewImage}
        />
      </View>
      <View style={styles.main}>
        <HistoryRideLabel title={title} subtitle={subtitle} details={details} fill={false} />
      </View>
      {weather ? (
        <RideWeatherLabel weather={weather} color={theme.neutral.textSecondary} fontSize={12} />
      ) : null}
      {checked === undefined ? (
        <CaretRightIcon size={16} color={theme.neutral.textDim} weight="bold" />
      ) : checked ? (
        <CheckSquareIcon size={22} color={theme.palette.sky.color} weight="fill" />
      ) : (
        <SquareIcon size={22} color={theme.neutral.textDim} />
      )}
    </Touchable>
  )
}

export function HistoryRideRowSkeleton() {
  const styles = useStyles()
  return (
    <View
      style={styles.row}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={[styles.preview, styles.skeletonBlock]} />
      <View style={[styles.main, styles.skeletonDetails]}>
        <View style={[styles.skeletonBlock, styles.skeletonTitle]} />
        <View style={[styles.skeletonBlock, styles.skeletonSubtitle]} />
      </View>
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
  skeletonBlock: {
    opacity: 0.5,
    backgroundColor: t.neutral.border,
  },
  skeletonDetails: {
    gap: 8,
  },
  skeletonTitle: {
    width: '58%',
    height: 14,
    borderRadius: 4,
  },
  skeletonSubtitle: {
    width: '85%',
    height: 10,
    borderRadius: 3,
  },
  row: {
    height: ROW_HEIGHT,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: t.neutral.border,
    backgroundColor: t.neutral.surfaceDeep,
    paddingRight: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    overflow: 'hidden',
  },
  rowSelected: {
    borderColor: t.palette.sky.color,
  },
  main: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  preview: {
    width: PREVIEW_WIDTH,
    height: ROW_HEIGHT - 2,
    backgroundColor: t.control.background,
    overflow: 'hidden',
  },
  previewImage: {
    borderRadius: 0,
  },
}))
