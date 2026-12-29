import { Image } from 'expo-image'
import { PlayIcon } from 'phosphor-react-native'
import { View } from 'react-native'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { InMapMarker, useInMapMarkerRefresh } from '@/components/map/InMapMarker'

import { theme } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import type { MediaHistoryCluster } from '@/modules/history/lib/mediaHistory'

export function MediaHistoryPin({
  cluster,
  onPress,
}: {
  cluster: MediaHistoryCluster
  onPress: () => void
}) {
  return (
    <InMapMarker coordinate={cluster.coordinate}>
      <MediaHistoryPinButton cluster={cluster} onPress={onPress} />
    </InMapMarker>
  )
}

function MediaHistoryPinButton({
  cluster,
  onPress,
}: {
  cluster: MediaHistoryCluster
  onPress: () => void
}) {
  const styles = useStyles()
  const refresh = useInMapMarkerRefresh()
  const first = cluster.assets[0]
  const clustered = cluster.assets.length > 1
  return (
    <Touchable
      accessibilityLabel={
        clustered ? `Open ${cluster.assets.length} ride media assets` : `Open ${first.mediaType}`
      }
      onPress={onPress}
      style={[styles.pin, clustered && styles.cluster]}
    >
      {clustered ? (
        <Text variant="caption" weight="900" style={styles.count}>
          {cluster.assets.length}
        </Text>
      ) : (
        <>
          <Image
            source={first.uri}
            contentFit="cover"
            style={styles.thumbnail}
            onDisplay={refresh}
          />
          {first.mediaType === 'video' ? (
            <View style={styles.videoBadge}>
              <PlayIcon size={8} color={theme.palette.purple.text} weight="fill" />
            </View>
          ) : null}
        </>
      )}
    </Touchable>
  )
}

const useStyles = createThemedStyles((t) => ({
  pin: {
    width: 30,
    height: 30,
    borderRadius: 15,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: t.palette.purple.color,
    backgroundColor: t.neutral.surfaceDeep,
  },
  cluster: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbnail: {
    width: '100%',
    height: '100%',
  },
  count: { fontVariant: ['tabular-nums'] },
  videoBadge: {
    position: 'absolute',
    right: 2,
    bottom: 2,
    width: 12,
    height: 12,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.alpha(t.neutral.surfaceDeep, 0.6),
  },
}))
