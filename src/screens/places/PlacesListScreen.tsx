import { useRouter } from 'expo-router'
import {
  BookmarkSimpleIcon,
  BriefcaseIcon,
  CaretRightIcon,
  HouseIcon,
  ShieldCheckIcon,
  type Icon,
} from 'phosphor-react-native'
import { useCallback, useEffect } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import { Text } from '@/components/base/Text'
import { CollectionPage } from '@/components/settings/CollectionPage'
import type { TrioIcons } from '@/components/base/IconTrio'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { theme, type ThemeColor } from '@/constants/theme'
import type { DistanceUnit } from '@/helpers/units'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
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
  icon: Icon
  iconColor: ThemeColor
  ringColor: ThemeColor
  title: string
  subtitle?: string | null
  privacyActive?: boolean
  testID: string
  onPress: () => void
}

function PlaceRow({
  icon: IconComponent,
  iconColor,
  ringColor,
  title,
  subtitle,
  privacyActive = false,
  testID,
  onPress,
}: PlaceRowProps) {
  const neutral = useResolvedNeutralColors()

  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: neutral.surface }]}
    >
      <View style={[styles.ring, { borderColor: ringColor }]}>
        <IconComponent size={18} color={iconColor} weight="duotone" />
      </View>
      <View style={styles.rowBody}>
        <Text style={styles.rowTitle}>{title}</Text>
        {subtitle ? (
          <View style={styles.statusRow}>
            {privacyActive ? (
              <ShieldCheckIcon size={14} color={theme.palette.green.color} weight="duotone" />
            ) : null}
            <Text
              style={[
                styles.rowSubtitle,
                privacyActive ? { color: theme.palette.green.text } : { color: neutral.textMuted },
              ]}
            >
              {subtitle}
            </Text>
          </View>
        ) : null}
      </View>
      <CaretRightIcon size={18} color={neutral.textMuted} weight="bold" />
    </Pressable>
  )
}

function savedPlaceSubtitle(place: Place, distanceUnit: DistanceUnit): string | null {
  if (!place.privacyZoneEnabled) return null
  return `Privacy zone · ${formatPrivacyRadius(place.privacyRadiusMeters, distanceUnit)}`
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
        {places.map((place) => {
          const iconMeta = getPlaceIconMeta(place.icon)
          return (
            <PlaceRow
              key={place.id}
              icon={iconMeta.icon}
              iconColor={iconMeta.color}
              ringColor={iconMeta.color}
              title={place.name}
              subtitle={savedPlaceSubtitle(place, distanceUnit)}
              privacyActive={place.privacyZoneEnabled}
              testID={`place-row-${place.id}`}
              onPress={() => openEditor({ placeId: place.id })}
            />
          )
        })}
      </SettingsCard>
    </CollectionPage>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 12,
  },
  ring: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBody: {
    flex: 1,
    gap: 3,
  },
  rowTitle: {
    color: theme.neutral.textPrimary,
    fontSize: 15,
    fontWeight: '600',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  rowSubtitle: {
    fontSize: 12,
    fontWeight: '500',
  },
})
