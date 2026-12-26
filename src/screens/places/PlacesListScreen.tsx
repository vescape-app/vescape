import { useRouter } from 'expo-router'
import {
  BookmarkSimpleIcon,
  BriefcaseIcon,
  HouseIcon,
  ShieldCheckIcon,
} from 'phosphor-react-native'
import { useCallback, useEffect } from 'react'
import { StyleSheet, View } from 'react-native'

import { ListRow } from '@/components/base/ListRow'
import { Text } from '@/components/base/Text'
import { CollectionPage } from '@/components/settings/CollectionPage'
import type { TrioIcons } from '@/components/base/IconTrio'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { theme } from '@/constants/theme'
import type { DistanceUnit } from '@/helpers/units'
import { getPlaceIconMeta } from '@/modules/map/lib/placeIcons'
import { formatPrivacyRadius } from '@/modules/map/lib/placeRadius'
import { usePlaceStore, type Place } from '@/modules/map/store/placeStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import { placeEditorHref, type PlaceEditorParams } from '@/navigation/routes'

const PLACES_ICONS: TrioIcons = [
  { icon: HouseIcon, accent: 'purple' },
  { icon: BookmarkSimpleIcon, accent: 'green' },
  { icon: BriefcaseIcon, accent: 'sky' },
]

interface PlaceRowProps {
  place: Place
  distanceUnit: DistanceUnit
  onPress: () => void
}

function PlaceRow({ place, distanceUnit, onPress }: PlaceRowProps) {
  const { icon, color } = getPlaceIconMeta(place.icon)
  return (
    <ListRow
      testID={`place-row-${place.id}`}
      icon={icon}
      iconColor={color}
      label={place.name}
      meta={
        place.privacyZoneEnabled ? (
          <View style={styles.privacy}>
            <ShieldCheckIcon size={14} color={theme.palette.green.color} weight="duotone" />
            <Text variant="hint" tone="green">
              Privacy zone · {formatPrivacyRadius(place.privacyRadiusMeters, distanceUnit)}
            </Text>
          </View>
        ) : null
      }
      onPress={onPress}
    />
  )
}

export function PlacesListScreen() {
  const router = useRouter()
  const places = usePlaceStore((s) => s.places)
  const loaded = usePlaceStore((s) => s.loaded)
  const load = usePlaceStore((s) => s.load)
  const distanceUnit = useSettingsStore((s) => s.distanceUnit)

  useEffect(() => {
    void load()
  }, [load])

  const openEditor = useCallback(
    (params?: PlaceEditorParams) => router.push(placeEditorHref(params)),
    [router],
  )

  return (
    <CollectionPage
      icons={PLACES_ICONS}
      emptyTitle="Save the spots you ride to"
      emptyDescription="Find them fast in map search. A privacy zone skips recording and hides you on Public Ride."
      description="Shown on the map and in map search."
      addLabel="Add place"
      addTestID="places-add-button"
      onAdd={() => openEditor()}
      empty={places.length === 0}
      loading={!loaded}
    >
      <SettingsCard>
        {places.map((place) => (
          <PlaceRow
            key={place.id}
            place={place}
            distanceUnit={distanceUnit}
            onPress={() => openEditor({ placeId: place.id })}
          />
        ))}
      </SettingsCard>
    </CollectionPage>
  )
}

const styles = StyleSheet.create({
  privacy: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
})
