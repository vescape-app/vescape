import {
  MapPinIcon,
  PathIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
  TimerIcon,
  type Icon,
} from 'phosphor-react-native'
import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import type { MapPoint } from 'vescape-core'

import { Button } from '@/components/base/Button'
import { Text } from '@/components/base/Text'
import { theme, type ThemeColor } from '@/constants/theme'
import { textVariants } from '@/constants/typography'
import { fmtRideDuration } from '@/helpers/format'
import { formatDate } from '@/helpers/time'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { MapPointMediaPreview } from '@/modules/map-points/components/MapPointMediaPreview'
import {
  MapSheet,
  MapSheetIcon,
  MapSheetInput,
  MapSheetTitle,
} from '@/modules/map-points/components/MapSheet'
import {
  getMapPointKindIcon,
  getPlaceCategoryIcon,
} from '@/modules/map-points/constants/mapPointIcons'
import {
  getMapPointKindColor,
  getMapPointKindLabel,
  getMapPointKindTextColor,
  MAP_POINT_MEDIA_ENABLED,
} from '@/modules/map-points/constants/mapPoints'
import type { MapPointMediaAsset } from '@/modules/map-points/store/mapPointPhotoFiles'
import type { MapSelection } from '@/modules/map/lib/mapSelection'
import { getPlaceIconMeta } from '@/modules/map/lib/placeIcons'

export interface MapTargetSideAction {
  accessibilityLabel: string
  accent?: ThemeColor
  icon: Icon
  onPress: () => void
}

export interface MapTargetSheetAction extends MapTargetSideAction {
  label: string
  accent: ThemeColor
}

export function MapTargetSheetFrame({
  target,
  bottom,
  header,
  fallbackColor,
  onDismiss,
  onFocusTarget,
  animateEntrance,
  children,
}: {
  target: MapSelection
  bottom: number
  header: ReactNode
  fallbackColor?: ThemeColor
  onDismiss?: () => void
  onFocusTarget?: () => void
  animateEntrance?: boolean
  children: ReactNode
}) {
  return (
    <MapSheet
      bottom={bottom}
      icon={<MapTargetIdentityIcon target={target} fallbackColor={fallbackColor} />}
      header={header}
      closeLabel="Close target"
      onClose={onDismiss}
      onFocusTarget={onFocusTarget}
      animateEntrance={animateEntrance}
    >
      {children}
    </MapSheet>
  )
}

export function MapTargetIdentityIcon({
  target,
  fallbackColor = theme.map.target,
}: {
  target: MapSelection
  fallbackColor?: ThemeColor
}) {
  if (target.type === 'mapPoint') {
    const { category } = target.point
    return (
      <MapSheetIcon
        icon={getMapPointKindIcon(category)}
        color={getMapPointKindColor(category)}
        iconColor={getMapPointKindTextColor(category)}
      />
    )
  }
  if (target.type === 'savedPlace') {
    const { icon, color } = getPlaceIconMeta(target.icon)
    return <MapSheetIcon icon={icon} color={color} />
  }
  return (
    <MapSheetIcon
      icon={target.type === 'place' ? getPlaceCategoryIcon(target.category) : MapPinIcon}
      color={fallbackColor}
    />
  )
}

export function getMapTargetDisplayTitle(target: MapSelection) {
  return target.type === 'mapPoint'
    ? target.point.name?.trim() || getMapPointKindLabel(target.point.category)
    : target.title
}

export function MapTargetReadHeader({
  target,
  onSignInForDetails,
}: {
  target: MapSelection
  onSignInForDetails?: () => void
}) {
  const { dateFormat } = useUserPreferences()
  const title = <MapSheetTitle>{getMapTargetDisplayTitle(target)}</MapSheetTitle>
  if (target.type === 'mapPoint') {
    return (
      <>
        {title}
        <Text variant="caption" tone="secondary" weight="700" numberOfLines={1}>
          Vescape rider · {formatDate(target.point.createdAt, dateFormat)}
        </Text>
      </>
    )
  }

  const detail =
    target.loadingDetails && !onSignInForDetails
      ? 'Loading details'
      : target.subtitle || `${target.latitude.toFixed(5)}, ${target.longitude.toFixed(5)}`

  return (
    <>
      {title}
      <Text variant="note" tone="secondary" weight="700" numberOfLines={2}>
        {detail}
      </Text>
      {!target.subtitle && onSignInForDetails && (
        <Button
          variant="link"
          label="Sign in to see more details"
          onPress={onSignInForDetails}
          style={styles.signIn}
        />
      )}
    </>
  )
}

export function MapTargetEditHeader({
  point,
  name,
  onChangeName,
}: {
  point: MapPoint
  name: string
  onChangeName: (name: string) => void
}) {
  return (
    <MapSheetInput
      value={name}
      onChangeText={onChangeName}
      placeholder={getMapPointKindLabel(point.category)}
      style={styles.nameInput}
      accessibilityLabel="Map feature name"
    />
  )
}

export function MapPointDetails({
  point,
  media,
}: {
  point: MapPoint
  media: readonly MapPointMediaAsset[]
}) {
  const description = point.description?.trim()
  return (
    <>
      {description ? (
        <Text variant="note" tone="secondary" weight="700" style={styles.description}>
          {description}
        </Text>
      ) : null}
      {MAP_POINT_MEDIA_ENABLED && media.length > 0 ? <MapPointMediaPreview assets={media} /> : null}
      <View style={styles.voteCount}>
        {point.score < 0 ? (
          <ThumbsDownIcon size={14} color={theme.status.error.text} weight="fill" />
        ) : (
          <ThumbsUpIcon size={14} color={theme.palette.cyan.text} weight="fill" />
        )}
        <Text variant="caption" tone="secondary" weight="700">
          {point.score}
        </Text>
      </View>
    </>
  )
}

export function MapPathFacts({
  distance,
  durationSeconds,
  color = theme.neutral.textSecondary,
}: {
  distance: string
  durationSeconds: number
  color?: ThemeColor
}) {
  return (
    <View style={styles.pathFacts}>
      <PathIcon size={16} color={color} weight="bold" />
      <Text variant="detail" weight="800" style={[styles.pathFact, { color }]}>
        {distance}
      </Text>
      {durationSeconds > 0 ? (
        <>
          <TimerIcon size={16} color={color} weight="bold" />
          <Text variant="detail" weight="800" style={[styles.pathFact, { color }]}>
            {fmtRideDuration(durationSeconds)}
          </Text>
        </>
      ) : null}
    </View>
  )
}

export function MapTargetActionRow({ children }: { children: ReactNode }) {
  return <View style={styles.actionRow}>{children}</View>
}

export function MapTargetPrimaryAction({ action }: { action: MapTargetSheetAction }) {
  return <Button {...action} size="lg" style={styles.primaryAction} />
}

const styles = StyleSheet.create({
  primaryAction: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: theme.space.sm,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  description: {
    paddingRight: 36,
  },
  nameInput: {
    ...textVariants.label,
    fontWeight: '900',
    minHeight: 38,
    paddingHorizontal: 10,
  },
  pathFact: {
    fontVariant: ['tabular-nums'],
  },
  pathFacts: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  signIn: {
    alignSelf: 'flex-start',
  },
  voteCount: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
})
