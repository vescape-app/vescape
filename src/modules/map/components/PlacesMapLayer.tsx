import { FillLayer, LineLayer, ShapeSource } from '@rnmapbox/maps'
import { useEffect, useMemo } from 'react'
import { processColor } from 'react-native'

import { theme } from '@/constants/theme'
import { makeCircleFeature } from '@/helpers/mapGeometry'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { MapPin } from '@/modules/map/components/MapPin'
import { getPlaceIconMeta } from '@/modules/map/lib/placeIcons'
import { usePlaceStore, type Place } from '@/modules/map/store/placeStore'

const ZONE_LINE_WIDTH = 1.5
const ZONE_DASH: [number, number] = [3, 3]

export function PlacesMapLayer({
  hiddenPlaceIds,
  onSelectPlace,
}: {
  hiddenPlaceIds: readonly string[]
  onSelectPlace?: (place: Place) => void
}) {
  const neutral = useResolvedNeutralColors()
  const places = usePlaceStore((s) => s.places)
  const loaded = usePlaceStore((s) => s.loaded)
  const load = usePlaceStore((s) => s.load)

  useEffect(() => {
    if (!loaded) void load()
  }, [loaded, load])

  const zoneShape = useMemo<GeoJSON.FeatureCollection>(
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

  return (
    <>
      {zoneShape.features.length > 0 ? (
        <ShapeSource id="privacy-zones" shape={zoneShape}>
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
      ) : null}
      {places
        .filter((place) => !hiddenPlaceIds.includes(place.id))
        .map((place) => {
          const meta = getPlaceIconMeta(place.icon)
          return (
            <MapPin
              key={place.id}
              id={`center-place-${place.id}`}
              coordinate={[place.centerLongitude, place.centerLatitude]}
              color={meta.color}
              icon={meta.icon}
              onSelected={onSelectPlace ? () => onSelectPlace(place) : undefined}
            />
          )
        })}
    </>
  )
}
