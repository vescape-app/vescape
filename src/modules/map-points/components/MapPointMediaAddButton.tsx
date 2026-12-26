import { CameraIcon, PlusIcon, VideoCameraIcon } from 'phosphor-react-native'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/base/Button'
import { IconButton } from '@/components/base/IconButton'

export function MapPointMediaActions({
  loading,
  onAdd,
  onCapturePhoto,
  onCaptureVideo,
}: {
  loading: boolean
  onAdd: () => void
  onCapturePhoto: () => void
  onCaptureVideo: () => void
}) {
  return (
    <View style={styles.row}>
      <Button
        label="Add Photos & Videos"
        icon={PlusIcon}
        variant="secondary"
        loading={loading}
        onPress={onAdd}
        style={styles.addButton}
      />
      <IconButton
        icon={CameraIcon}
        loading={loading}
        onPress={onCapturePhoto}
        accessibilityLabel="Take photo"
      />
      <IconButton
        icon={VideoCameraIcon}
        loading={loading}
        onPress={onCaptureVideo}
        accessibilityLabel="Record video"
      />
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  addButton: {
    flex: 1,
    minWidth: 0,
  },
})
