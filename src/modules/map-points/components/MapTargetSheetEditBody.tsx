import { TrashIcon } from 'phosphor-react-native'
import { useState } from 'react'
import { Keyboard, Modal, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native'
import type { MapPoint, MapPointPatch } from 'vescape-core'

import { InlineError } from '@/components/base/InlineError'
import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import { useAsyncAction } from '@/hooks/useAsyncAction'
import { useColoredAction, useResolvedNeutralColors } from '@/hooks/useTheme'
import { useKeyboardLift } from '@/hooks/useKeyboardLift'
import { MapPointMediaActions } from '@/modules/map-points/components/MapPointMediaAddButton'
import { MapPointMediaPreview } from '@/modules/map-points/components/MapPointMediaPreview'
import {
  MapTargetActionRow,
  MapTargetEditHeader,
  MapTargetSheetFrame,
  mapTargetSheetChromeStyles,
} from '@/modules/map-points/components/mapTargetSheetChrome'
import { mapSheetStyles } from '@/modules/map-points/components/mapSheetStyles'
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
  const deleteSurface = useColoredAction(theme.palette.red.color)
  const { run, pending, error } = useAsyncAction()
  const neutral = useResolvedNeutralColors()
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
      <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={close} />
      <View pointerEvents={pending ? 'none' : 'box-none'} style={StyleSheet.absoluteFill}>
        <MapTargetSheetFrame
          target={target}
          bottom={sheetBottom}
          header={<MapTargetEditHeader point={point} name={name} onChangeName={setName} />}
          onDismiss={close}
          onFocusTarget={onFocusTarget}
        >
          <View style={styles.draftFields}>
            <TextInput
              allowFontScaling={false}
              value={description}
              onChangeText={setDescription}
              placeholder="Description"
              placeholderTextColor={neutral.textMuted}
              multiline
              style={[
                mapTargetSheetChromeStyles.input,
                styles.descriptionInput,
                {
                  backgroundColor: theme.alpha(neutral.bg, 0.75),
                  borderColor: theme.alpha(neutral.textSecondary, 0.3),
                  color: neutral.textPrimary,
                },
              ]}
              accessibilityLabel="Map feature description"
            />
            {MAP_POINT_MEDIA_ENABLED ? (
              <View style={mapTargetSheetChromeStyles.mediaBox}>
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
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Delete map feature"
                onPress={onDelete}
                style={({ pressed }) => [
                  styles.deleteIconButton,
                  { backgroundColor: deleteSurface, borderColor: theme.palette.red.color },
                  pressed && mapSheetStyles.mapTargetNavigatePressed,
                ]}
              >
                <TrashIcon size={18} color={theme.palette.red.light} weight="bold" />
              </Pressable>
            ) : null}
            {error && (
              <View>
                <InlineError message={error} />
                <Pressable accessibilityRole="button" onPress={onDismiss}>
                  <Text>Discard changes</Text>
                </Pressable>
              </View>
            )}
          </MapTargetActionRow>
        </MapTargetSheetFrame>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  deleteIconButton: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  descriptionInput: {
    minHeight: 72,
    paddingTop: 10,
    textAlignVertical: 'top',
  },
  draftFields: {
    gap: 8,
  },
})
