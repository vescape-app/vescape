import {
  BookmarkSimpleIcon,
  PencilSimpleIcon,
  PlusIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
} from 'phosphor-react-native'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/base/Button'
import { IconButton } from '@/components/base/IconButton'
import { theme } from '@/constants/theme'
import {
  MapPointDetails,
  MapTargetActionRow,
  type MapTargetSheetAction,
  MapTargetPrimaryAction,
  MapTargetReadHeader,
  MapTargetSheetFrame,
} from '@/modules/map-points/components/mapTargetSheetChrome'
import type { MapPointMediaAsset } from '@/modules/map-points/store/mapPointPhotoFiles'
import type { MapSelection } from '@/modules/map/lib/mapSelection'

export function MapTargetSelectBody({
  target,
  bottom,
  action,
  media,
  onSignInForDetails,
  onAddFeature,
  onEdit,
  onSavePlace,
  onEditPlace,
  onVoteMapPoint,
  onDismiss,
  onFocusTarget,
}: {
  target: MapSelection
  bottom: number
  action: MapTargetSheetAction
  media: readonly MapPointMediaAsset[]
  onSignInForDetails?: () => void
  onAddFeature?: () => void
  onEdit?: () => void
  onSavePlace?: () => void
  onEditPlace?: () => void
  onVoteMapPoint?: (id: string, reaction: 'up' | 'down' | null) => boolean
  onDismiss?: () => void
  onFocusTarget?: () => void
}) {
  const point = target.type === 'mapPoint' ? target.point : null

  return (
    <MapTargetSheetFrame
      target={target}
      bottom={bottom}
      header={<MapTargetReadHeader target={target} onSignInForDetails={onSignInForDetails} />}
      fallbackColor={action.accent}
      onDismiss={onDismiss}
      onFocusTarget={onFocusTarget}
    >
      {point ? <MapPointDetails point={point} media={media} /> : null}
      <MapTargetActionRow>
        {point && onEdit ? (
          <Button
            size="lg"
            label="Edit"
            icon={PencilSimpleIcon}
            accessibilityLabel="Edit map feature"
            onPress={onEdit}
            style={styles.editButton}
          />
        ) : null}
        {point && onVoteMapPoint ? (
          <MapPointVoteButtons point={point} onVote={onVoteMapPoint} />
        ) : null}
        <MapTargetPrimaryAction action={action} />
        {target.type === 'savedPlace' && onEditPlace ? (
          <IconButton
            icon={PencilSimpleIcon}
            size="md"
            onPress={onEditPlace}
            accessibilityLabel="Edit place"
          />
        ) : null}
        {(target.type === 'place' || target.type === 'coordinate') && onSavePlace ? (
          <IconButton
            icon={BookmarkSimpleIcon}
            size="md"
            onPress={onSavePlace}
            accent={theme.palette.green.light}
            accessibilityLabel="Save place"
          />
        ) : null}
        {(target.type === 'place' || target.type === 'coordinate') && onAddFeature ? (
          <IconButton
            icon={PlusIcon}
            size="md"
            onPress={onAddFeature}
            accent={theme.palette.cyan.light}
            accessibilityLabel="Add map feature here"
          />
        ) : null}
      </MapTargetActionRow>
    </MapTargetSheetFrame>
  )
}

function MapPointVoteButtons({
  point,
  onVote,
}: {
  point: Extract<MapSelection, { type: 'mapPoint' }>['point']
  onVote: (id: string, reaction: 'up' | 'down' | null) => boolean
}) {
  const reaction = point.myReaction
  return (
    <View style={styles.voteGroup}>
      <IconButton
        icon={ThumbsUpIcon}
        size="md"
        selected={reaction === 'up'}
        accent={reaction === 'up' ? theme.palette.cyan.color : undefined}
        accessibilityLabel="Vote map feature up"
        onPress={() => onVote(point.id, reaction === 'up' ? null : 'up')}
      />
      <IconButton
        icon={ThumbsDownIcon}
        size="md"
        selected={reaction === 'down'}
        accent={reaction === 'down' ? theme.palette.red.color : undefined}
        accessibilityLabel="Vote map feature down"
        onPress={() => onVote(point.id, reaction === 'down' ? null : 'down')}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  editButton: {
    paddingHorizontal: theme.space.md,
  },
  voteGroup: {
    flexDirection: 'row',
    gap: 4,
  },
})
