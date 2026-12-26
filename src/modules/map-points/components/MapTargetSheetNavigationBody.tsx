import { WarningIcon } from 'phosphor-react-native'
import type { ReactNode } from 'react'
import { ActivityIndicator, StyleSheet, View } from 'react-native'

import { useFormat } from '@/hooks/useFormat'
import { IconButton } from '@/components/base/IconButton'
import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import {
  MapPathFacts,
  MapPointDetails,
  MapTargetActionRow,
  MapTargetPrimaryAction,
  MapTargetReadHeader,
  MapTargetSheetFrame,
  type MapTargetSheetAction,
  type MapTargetSideAction,
} from '@/modules/map-points/components/mapTargetSheetChrome'
import type { MapPointMediaAsset } from '@/modules/map-points/store/mapPointPhotoFiles'
import type { MapSelection } from '@/modules/map/lib/mapSelection'

export function MapTargetNavigationBody({
  target,
  bottom,
  action,
  sideActions,
  notice,
  path,
  computing = false,
  profileSelector,
  media,
  onDismiss,
  onFocusTarget,
}: {
  target: MapSelection
  bottom: number
  action: MapTargetSheetAction
  sideActions?: readonly MapTargetSideAction[]
  notice?: string | null
  path?: { distanceMeters: number; durationSeconds: number } | null
  computing?: boolean
  profileSelector?: ReactNode
  media: readonly MapPointMediaAsset[]
  onDismiss?: () => void
  onFocusTarget?: () => void
}) {
  return (
    <MapTargetSheetFrame
      target={target}
      bottom={bottom}
      header={<MapTargetReadHeader target={target} />}
      fallbackColor={action.accent}
      onDismiss={onDismiss}
      onFocusTarget={onFocusTarget}
      animateEntrance
    >
      {target.type === 'mapPoint' ? <MapPointDetails point={target.point} media={media} /> : null}
      <PathFacts computing={computing} notice={notice} path={path} />
      {profileSelector ? <View style={styles.centered}>{profileSelector}</View> : null}
      <MapTargetActionRow>
        {sideActions?.slice(0, 1).map((sideAction) => (
          <IconButton key={sideAction.accessibilityLabel} size="md" {...sideAction} />
        ))}
        <MapTargetPrimaryAction action={action} />
        {sideActions?.slice(1).map((sideAction) => (
          <IconButton key={sideAction.accessibilityLabel} size="md" {...sideAction} />
        ))}
      </MapTargetActionRow>
    </MapTargetSheetFrame>
  )
}

function PathFacts({
  computing,
  notice,
  path,
}: {
  computing: boolean
  notice?: string | null
  path?: { distanceMeters: number; durationSeconds: number } | null
}) {
  const { formatDistance } = useFormat()
  if (computing) {
    return (
      <View style={styles.computing}>
        <ActivityIndicator size="small" color={theme.neutral.textSecondary} />
        <Text variant="detail" tone="secondary" weight="700">
          Finding a path…
        </Text>
      </View>
    )
  }

  if (notice) {
    return (
      <View style={styles.notice}>
        <WarningIcon size={16} color={theme.status.warning.text} weight="bold" />
        <Text variant="hint" tone="warning" weight="700" style={styles.noticeText}>
          {notice}
        </Text>
      </View>
    )
  }

  if (!path || path.distanceMeters <= 0) return null

  return (
    <View style={styles.centered}>
      <MapPathFacts
        distance={formatDistance(path.distanceMeters)}
        durationSeconds={path.durationSeconds}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  centered: {
    alignItems: 'center',
  },
  computing: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingRight: 36,
  },
  noticeText: {
    flexShrink: 1,
  },
})
