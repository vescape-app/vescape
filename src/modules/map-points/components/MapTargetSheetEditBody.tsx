import { TrashIcon } from 'phosphor-react-native'
import { useState } from 'react'
import { Keyboard, Modal, Platform, StyleSheet, View } from 'react-native'
import type { MapPoint, MapPointPatch } from 'vescape-core'

import { Button } from '@/components/base/Button'
import { IconButton } from '@/components/base/IconButton'
import { InlineError } from '@/components/base/InlineError'
import { Touchable } from '@/components/base/Touchable'
import { useAsyncAction } from '@/hooks/useAsyncAction'
import { useKeyboardLift } from '@/hooks/useKeyboardLift'
import { MapPointMediaActions } from '@/modules/map-points/components/MapPointMediaAddButton'
import { MapPointMediaPreview } from '@/modules/map-points/components/MapPointMediaPreview'
import {
  MapTargetActionRow,
  MapTargetEditHeader,
  MapTargetSheetFrame,
} from '@/modules/map-points/components/mapTargetSheetChrome'
import { MapSheetInput } from '@/modules/map-points/components/MapSheet'
import { MAP_POINT_MEDIA_ENABLED } from '@/modules/map-points/constants/mapPoints'
import type { MapPointMediaController } from '@/modules/map-points/hooks/useMapPointMedia'
import type { MapSelection } from '@/modules/map/lib/mapSelection'

export function MapTargetEditBody({
  target,
  bottom,
  media,
  onSaveMapPoint,
  onDelete,
  onDismiss,
  onFocusTarget,
}: {
  target: Extract<MapSelection, { type: 'mapPoint' }>
  bottom: number
  media: MapPointMediaController
  onSaveMapPoint?: (id: string, patch: MapPointPatch) => Promise<MapPoint | null>
  onDelete?: () => void
  onDismiss?: () => void
  onFocusTarget?: () => void
}) {
  const point = target.point
  const [initial] = useState(() => ({
    name: point.name ?? '',
    description: point.description ?? '',
  }))
  const [name, setName] = useState(initial.name)
  const [description, setDescription] = useState(initial.description)
  const keyboardLift = useKeyboardLift(Platform.OS === 'ios')
  const sheetBottom = Math.max(bottom, keyboardLift + 12)
  const { run, pending, error } = useAsyncAction()
  const finishEditing = async () => {
    if (pending) return
    const patch: MapPointPatch = {}
    if (name !== initial.name) patch.name = name
    if (description !== initial.description) patch.description = description
    if (Object.keys(patch).length) {
      Keyboard.dismiss()
      const saved = await run(
        async () => (await onSaveMapPoint?.(point.id, patch)) != null,
        'Could not save this map feature. Close again to retry.',
      )
      if (!saved) return
    }
    onDismiss?.()
  }

  const close = () => {
    void finishEditing()
  }

  return (
    <Modal transparent visible onRequestClose={close}>
      <Touchable
        accessible={false}
        accessibilityRole="none"
        feedback="none"
        style={StyleSheet.absoluteFill}
        onPress={close}
      />
      <View pointerEvents={pending ? 'none' : 'box-none'} style={StyleSheet.absoluteFill}>
        <MapTargetSheetFrame
          target={target}
          bottom={sheetBottom}
          header={<MapTargetEditHeader point={point} name={name} onChangeName={setName} />}
          onDismiss={close}
          onFocusTarget={onFocusTarget}
        >
          <View style={styles.draftFields}>
            <MapSheetInput
              value={description}
              onChangeText={setDescription}
              placeholder="Description"
              multiline
              style={styles.descriptionInput}
              accessibilityLabel="Map feature description"
            />
            {MAP_POINT_MEDIA_ENABLED ? (
              <View style={styles.mediaBox}>
                <MapPointMediaPreview assets={media.assets} onRemove={media.remove} />
                <MapPointMediaActions
                  loading={media.saving}
                  onAdd={() => void media.pick()}
                  onCapturePhoto={() => void media.capture(['images'])}
                  onCaptureVideo={() => void media.capture(['videos'])}
                />
              </View>
            ) : null}
          </View>
          <MapTargetActionRow>
            {onDelete ? (
              <IconButton
                icon={TrashIcon}
                size="md"
                destructive
                accessibilityLabel="Delete map feature"
                onPress={onDelete}
              />
            ) : null}
            {error && (
              <View>
                <InlineError message={error} />
                <Button variant="link" label="Discard changes" onPress={() => onDismiss?.()} />
              </View>
            )}
          </MapTargetActionRow>
        </MapTargetSheetFrame>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  descriptionInput: {
    minHeight: 72,
    paddingTop: 10,
    textAlignVertical: 'top',
  },
  draftFields: {
    gap: 8,
  },
  mediaBox: {
    gap: 12,
  },
})
