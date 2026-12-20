import { useNavigation, useRouter, type Href } from 'expo-router'
import {
  BriefcaseIcon,
  CaretRightIcon,
  HouseIcon,
  PlusIcon,
  ShieldCheckIcon,
  type Icon,
} from 'phosphor-react-native'
import { useCallback, useEffect, useLayoutEffect, useMemo } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { Button } from '@/components/base/Button'
import { IconButton } from '@/components/base/IconButton'
import { PageScrollView } from '@/components/base/PageScrollView'
import { Text } from '@/components/base/Text'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme, type ThemeColor } from '@/constants/theme'
import type { DistanceUnit } from '@/helpers/units'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { getPlaceIconMeta } from '@/modules/map/lib/placeIcons'
import { formatPrivacyRadius } from '@/modules/map/lib/placeRadius'
import { usePlaceStore, type Place } from '@/modules/map/store/placeStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import { routes, type PlaceEditorParams } from '@/navigation/routes'

interface PlaceRowProps {
  icon: Icon
  iconColor: ThemeColor
  ringColor: ThemeColor
  title: string
  subtitle: string
  privacyActive?: boolean
  unset?: boolean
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
  unset = false,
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
        <Text style={[styles.rowTitle, unset && { color: neutral.textSecondary }]}>{title}</Text>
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
      </View>
      {unset ? (
        <PlusIcon size={18} color={neutral.textMuted} weight="bold" />
      ) : (
        <CaretRightIcon size={18} color={neutral.textMuted} weight="bold" />
      )}
    </Pressable>
  )
}

function savedPlaceSubtitle(place: Place, distanceUnit: DistanceUnit): string {
  if (!place.privacyZoneEnabled) return 'Map shortcut only'
  return `Privacy zone · ${formatPrivacyRadius(place.privacyRadiusMeters, distanceUnit)}`
}

export function PlacesListScreen() {
  const router = useRouter()
  const navigation = useNavigation()
  const neutral = useResolvedNeutralColors()
  const places = usePlaceStore((s) => s.places)
  const loaded = usePlaceStore((s) => s.loaded)
  const load = usePlaceStore((s) => s.load)
  const distanceUnit = useSettingsStore((s) => s.distanceUnit)

  useEffect(() => {
    void load()
  }, [load])

  const openEditor = useCallback(
    (params?: PlaceEditorParams) => {
      if (params && Object.keys(params).length > 0) {
        router.push({
          pathname: routes.settingsPlaceEdit as string,
          params: params as Record<string, string>,
        } as Href)
      } else {
        router.push(routes.settingsPlaceEdit)
      }
    },
    [router],
  )

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <IconButton
          icon={PlusIcon}
          testID="places-add-button"
          accessibilityLabel="Add place"
          onPress={() => openEditor()}
        />
      ),
    })
  }, [navigation, openEditor])

  const homePlace = useMemo(() => places.find((p) => p.preset === 'home'), [places])
  const workPlace = useMemo(() => places.find((p) => p.preset === 'work'), [places])
  const customPlaces = useMemo(() => places.filter((p) => p.preset === 'custom'), [places])

  const homeIconMeta = homePlace ? getPlaceIconMeta(homePlace.icon) : null
  const workIconMeta = workPlace ? getPlaceIconMeta(workPlace.icon) : null

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: neutral.bg }]} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.description, { color: neutral.textSecondary }]}>
          Saved locations for map search and optional privacy zones that drop ride recording and
          hide live presence.
        </Text>

        {!loaded ? (
          <View style={styles.loading}>
            <ActivityIndicator color={theme.palette.green.color} />
          </View>
        ) : (
          <>
            <SettingsSectionTitle>Essentials</SettingsSectionTitle>
            <SettingsCard separatorInset={66}>
              <PlaceRow
                icon={homeIconMeta?.icon ?? HouseIcon}
                iconColor={homeIconMeta?.color ?? neutral.textMuted}
                ringColor={homeIconMeta?.color ?? neutral.border}
                title={homePlace?.name ?? 'Home'}
                subtitle={
                  homePlace
                    ? savedPlaceSubtitle(homePlace, distanceUnit)
                    : 'Not set · tap to place on map'
                }
                privacyActive={homePlace?.privacyZoneEnabled ?? false}
                unset={!homePlace}
                testID="place-row-home"
                onPress={() =>
                  openEditor(homePlace ? { placeId: homePlace.id } : { preset: 'home' })
                }
              />
              <PlaceRow
                icon={workIconMeta?.icon ?? BriefcaseIcon}
                iconColor={workIconMeta?.color ?? neutral.textMuted}
                ringColor={workIconMeta?.color ?? neutral.border}
                title={workPlace?.name ?? 'Work'}
                subtitle={
                  workPlace
                    ? savedPlaceSubtitle(workPlace, distanceUnit)
                    : 'Not set · tap to place on map'
                }
                privacyActive={workPlace?.privacyZoneEnabled ?? false}
                unset={!workPlace}
                testID="place-row-work"
                onPress={() =>
                  openEditor(workPlace ? { placeId: workPlace.id } : { preset: 'work' })
                }
              />
            </SettingsCard>

            <SettingsSectionTitle>Saved places</SettingsSectionTitle>
            {customPlaces.length > 0 ? (
              <SettingsCard separatorInset={66}>
                {customPlaces.map((place) => {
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
            ) : (
              <Text style={[styles.emptyHint, { color: neutral.textMuted }]}>
                No custom places yet. Add favorite spots, charging stops, or parks.
              </Text>
            )}

            <View style={styles.footer}>
              <Button
                label="Add place"
                variant="secondary"
                icon={PlusIcon}
                testID="places-add-footer-button"
                onPress={() => openEditor()}
              />
            </View>
          </>
        )}
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    gap: 8,
  },
  description: {
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 4,
  },
  loading: {
    paddingVertical: 40,
    alignItems: 'center',
  },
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
  emptyHint: {
    fontSize: 13,
    lineHeight: 19,
    paddingHorizontal: 4,
    paddingVertical: 8,
  },
  footer: {
    marginTop: 12,
  },
})
