import { useRideFormat } from '@/modules/history/hooks/useRideFormat'
import {
  CaretDownIcon,
  ChartLineIcon,
  CloudArrowUpIcon,
  ImagesSquareIcon,
  StarIcon,
} from 'phosphor-react-native'
import { View } from 'react-native'

import { IconButton } from '@/components/base/IconButton'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { PrevNextSelector } from '@/components/controls/PrevNextSelector'
import { useSurfaceColors } from '@/components/controls/surface'
import { theme } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { HistoryRideLabel } from '@/modules/history/components/HistoryRideLabel'

interface HistoryPanelNavProps {
  titleStartMs: number
  titleEndMs: number
  boardName: string
  title?: string
  subtitle?: string
  canPrevious: boolean
  canNext: boolean
  favoriteMode: boolean
  favorited: boolean
  actionDisabled: boolean
  mediaCount: number
  mediaLoading: boolean
  onPrevious: () => void
  onNext: () => void
  onOpenList: () => void
  onOpenMediaDrawer: () => void
  onToggleFavorite: () => void
  onOpenShareInfo: () => void
  onOpenCharts: () => void
}

export function HistoryPanelNav({
  titleStartMs,
  titleEndMs,
  boardName,
  title,
  subtitle,
  canPrevious,
  canNext,
  favoriteMode,
  favorited,
  actionDisabled,
  mediaCount,
  mediaLoading,
  onPrevious,
  onNext,
  onOpenList,
  onOpenMediaDrawer,
  onToggleFavorite,
  onOpenShareInfo,
  onOpenCharts,
}: HistoryPanelNavProps) {
  const styles = useStyles()
  const { formatRideMeta, formatRideTime } = useRideFormat()
  const primaryLabel = title ?? formatRideTime(titleStartMs, titleEndMs)
  const secondaryLabel = subtitle ?? formatRideMeta(titleStartMs, titleEndMs, boardName)

  return (
    <View style={styles.navControls}>
      <View style={styles.navSide}>
        {favoriteMode ? (
          <>
            <IconButton
              icon={ImagesSquareIcon}
              onPress={onOpenMediaDrawer}
              loading={mediaLoading}
              size="lg"
              style={mediaCount > 0 ? styles.mediaEnabled : undefined}
              accessibilityLabel="Favorite media"
            />
            {mediaCount > 0 ? (
              <View style={styles.mediaCountBadge} pointerEvents="none">
                <Text variant="micro" tone="purple" weight="800" style={styles.mediaCountText}>
                  {mediaCount > 99 ? '99+' : mediaCount}
                </Text>
              </View>
            ) : null}
          </>
        ) : (
          <IconButton
            icon={ChartLineIcon}
            onPress={onOpenCharts}
            size="lg"
            testID="history-open-charts"
            accessibilityLabel="Full screen charts"
          />
        )}
      </View>
      <PrevNextSelector
        label={primaryLabel}
        previousDisabled={!canPrevious}
        nextDisabled={!canNext}
        onPrevious={onPrevious}
        onNext={onNext}
        previousTestID="history-previous-ride"
        nextTestID="history-next-ride"
        style={styles.navSelector}
        selectControl={
          <HistoryNavSelectButton
            title={primaryLabel}
            subtitle={secondaryLabel}
            onPress={onOpenList}
          />
        }
      />
      <View style={styles.navSide}>
        {favoriteMode ? (
          <IconButton
            icon={CloudArrowUpIcon}
            onPress={onOpenShareInfo}
            size="lg"
            testID="history-share-favorite"
            disabled={actionDisabled}
            accessibilityLabel="Share Favorite"
          />
        ) : (
          <IconButton
            icon={StarIcon}
            onPress={onToggleFavorite}
            size="lg"
            testID="history-favorite-ride"
            accent={favorited ? theme.palette.amber.color : undefined}
            disabled={actionDisabled}
            accessibilityLabel={favorited ? 'Edit Favorite' : 'Create Favorite'}
          />
        )}
      </View>
    </View>
  )
}

function HistoryNavSelectButton({
  title,
  subtitle,
  onPress,
}: {
  title: string
  subtitle: string
  onPress: () => void
}) {
  const styles = useStyles()
  const surface = useSurfaceColors()
  return (
    <Touchable
      testID="history-ride-list-button"
      feedback="control"
      style={styles.titleButton}
      onPress={onPress}
    >
      <HistoryRideLabel title={title} subtitle={subtitle} compact />
      <CaretDownIcon size={12} color={surface.textMuted} weight="bold" />
    </Touchable>
  )
}

const useStyles = createThemedStyles((t) => ({
  navControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    alignSelf: 'center',
    width: '100%',
    gap: 8,
  },
  navSide: {
    width: 54,
    height: 54,
  },
  navSelector: {
    flex: 1,
    minWidth: 0,
  },
  mediaEnabled: {
    borderColor: t.palette.purple.border,
    backgroundColor: t.palette.purple.bg,
  },
  mediaCountBadge: {
    position: 'absolute',
    top: 0,
    right: 0,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
    borderWidth: 1,
    borderColor: t.palette.purple.border,
    backgroundColor: t.palette.purple.bg,
  },
  mediaCountText: { fontVariant: ['tabular-nums'] },
  titleButton: {
    flex: 1,
    minWidth: 0,
    height: 54,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
}))
