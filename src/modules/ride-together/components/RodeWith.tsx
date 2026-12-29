import { LineLayer, ShapeSource } from '@rnmapbox/maps'
import { EyeIcon, EyeSlashIcon } from 'phosphor-react-native'
import { StyleSheet, View } from 'react-native'

import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { theme } from '@/constants/theme'
import { useResolvedAccentColors } from '@/hooks/useTheme'
import { riderMapColor } from '@/modules/ride-together/lib/riderColor'
import { useRodeWithStore } from '@/modules/ride-together/store/rodeWithStore'
import { MAP_DEFAULTS } from '@/modules/map/constants/mapStyles'

export function RodeWithTracks({ belowLayerID }: { belowLayerID: string }) {
  const tracks = useRodeWithStore((s) => s.tracks)
  const hidden = useRodeWithStore((s) => s.hidden)
  if (hidden) return null
  return tracks.map((track) => (
    <RiderTrackLine
      key={track.key}
      id={`rode-with-${track.key}`}
      accountId={track.accountId}
      coordinates={track.coordinates}
      belowLayerID={belowLayerID}
    />
  ))
}

function RiderTrackLine({
  id,
  accountId,
  coordinates,
  belowLayerID,
}: {
  id: string
  accountId: string
  coordinates: [number, number][]
  belowLayerID?: string
}) {
  const accents = useResolvedAccentColors()
  return (
    <ShapeSource
      id={`center-${id}-source`}
      shape={{ type: 'Feature', geometry: { type: 'LineString', coordinates }, properties: {} }}
    >
      <LineLayer
        id={`center-${id}-line`}
        belowLayerID={belowLayerID}
        style={{
          lineColor: riderMapColor({ id: accountId, stale: false }, accents),
          lineWidth: MAP_DEFAULTS.trailWidth,
          lineOpacity: 0.85,
          lineCap: 'round',
          lineJoin: 'round',
        }}
      />
    </ShapeSource>
  )
}

export function RodeWithRow() {
  const accents = useResolvedAccentColors()
  const riders = useRodeWithStore((s) => s.riders)
  const hidden = useRodeWithStore((s) => s.hidden)
  const toggleHidden = useRodeWithStore((s) => s.toggleHidden)
  if (riders.length === 0) return null
  const ToggleIcon = hidden ? EyeSlashIcon : EyeIcon
  return (
    <Touchable
      testID="history-rode-with"
      accessibilityRole="switch"
      checked={!hidden}
      accessibilityLabel={hidden ? 'Show riders on the map' : 'Hide riders on the map'}
      onPress={toggleHidden}
      feedback="control"
      style={styles.row}
    >
      <ToggleIcon size={14} color={theme.neutral.textPrimary} weight="bold" />
      <Text variant="micro" tone="muted" weight="700" style={styles.label}>
        Rode with
      </Text>
      <View style={styles.riders}>
        {riders.map((rider) => (
          <View key={rider.accountId} style={styles.rider}>
            <View
              style={[
                styles.dot,
                {
                  backgroundColor: riderMapColor({ id: rider.accountId, stale: hidden }, accents),
                },
              ]}
            />
            <Text variant="hint" weight="700" numberOfLines={1}>
              {rider.nick}
            </Text>
          </View>
        ))}
      </View>
    </Touchable>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  label: { textTransform: 'uppercase' },
  riders: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 10,
    rowGap: 2,
  },
  rider: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: 140,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
})
