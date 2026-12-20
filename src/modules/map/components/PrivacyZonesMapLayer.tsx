import { FillLayer, LineLayer, ShapeSource } from '@rnmapbox/maps'
import { useEffect, useMemo } from 'react'
import { processColor } from 'react-native'

import { theme } from '@/constants/theme'
import { makeCircleFeature } from '@/helpers/mapGeometry'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { usePlaceStore } from '@/modules/map/store/placeStore'

const ZONE_LINE_WIDTH = 1.5
const ZONE_DASH: [number, number] = [3, 3]

export function PrivacyZonesMapLayer() {
  const neutral = useResolvedNeutralColors()
  const places = usePlaceStore((s) => s.places)
  const loaded = usePlaceStore((s) => s.loaded)
  const load = usePlaceStore((s) => s.load)

  useEffect(() => {
    if (!loaded) void load()
  }, [loaded, load])

  const shape = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: places
        .filter((place) => place.privacyZoneEnabled)
        .map((place) =>
          makeCircleFeature(place.centerLongitude, place.centerLatitude, place.privacyRadiusMeters),
        ),
    }),
    [places],
  )

  if (shape.features.length === 0) return null

  return (
    <ShapeSource id="privacy-zones" shape={shape}>
      <FillLayer
        id="privacy-zone-fill"
        style={{
          fillColor: processColor(theme.palette.mono.black) as never,
          fillOpacity: 0.12,
        }}
      />
      <LineLayer
        id="privacy-zone-outline"
        style={{
          lineColor: theme.alpha(neutral.textSecondary, 0.7),
          lineWidth: ZONE_LINE_WIDTH,
          lineDasharray: ZONE_DASH,
        }}
      />
    </ShapeSource>
  )
}
