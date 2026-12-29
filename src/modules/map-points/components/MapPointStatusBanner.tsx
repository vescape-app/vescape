import { WarningCircleIcon } from 'phosphor-react-native'
import { View } from 'react-native'

import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { useMapStore } from '@/modules/map/store/mapStore'
import { useMapPointStore } from '@/modules/map-points/store/mapPointStore'

export function MapPointStatusBanner({ top }: { top: number }) {
  const styles = useStyles()
  const mapPointError = useMapPointStore((state) => state.error)
  const directionPointError = useMapStore((state) => state.error)
  const truncated = useMapPointStore((state) => state.truncated)
  const error = directionPointError ?? mapPointError

  const message =
    error ?? (truncated ? 'Showing the closest map features only. Zoom in for more.' : null)
  if (!message) return null

  return (
    <View pointerEvents="none" style={[styles.banner, { top }, error ? styles.error : null]}>
      <WarningCircleIcon
        size={15}
        color={error ? theme.status.error.text : theme.neutral.textSecondary}
        weight="fill"
      />
      <Text
        variant="hint"
        tone={error ? 'error' : 'secondary'}
        style={styles.text}
        numberOfLines={2}
      >
        {message}
      </Text>
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
  banner: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    backgroundColor: t.alpha(t.neutral.bg, 0.85),
    borderColor: t.neutral.border,
  },
  error: {
    backgroundColor: t.alpha(t.status.error.bg, 0.85),
    borderColor: t.status.error.border,
  },
  text: {
    flex: 1,
  },
}))
