import { View } from 'react-native'

import { Banner } from '@/components/base/Banner'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { useBleStore } from '@/modules/board/store/bleStore'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'

export function AppStorageFailureBanner({ top }: { top: number }) {
  const styles = useStyles()
  const failure = useBleStore((state) => state.recordingFailure)
  const settingsError = useSettingsStore((state) => state.loadError ?? state.writeError)
  const boardError = useBoardStore((state) => state.loadError)
  if (!failure && !settingsError && !boardError) return null

  const message = failure
    ? failure.kind === 'full_disk'
      ? 'Recording stopped. Free storage, then restart Vescape.'
      : failure?.storageUnavailable
        ? 'App storage is unavailable. Restart Vescape before using storage features.'
        : 'Recording stopped because it could not be saved. Restart Vescape before recording again.'
    : (settingsError ?? boardError ?? '')

  return (
    <View pointerEvents="none" style={[styles.container, { top }]} testID="storage-failure-banner">
      <Banner variant="error" title="App Storage Failure" message={message} />
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
  container: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 200,
    padding: 12,
    borderRadius: 8,
    backgroundColor: t.neutral.surface,
  },
}))
