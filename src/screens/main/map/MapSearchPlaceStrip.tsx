import { GearSixIcon, ShieldCheckIcon, type Icon } from 'phosphor-react-native'
import { useEffect, useMemo, useRef } from 'react'
import { ScrollView } from 'react-native'

import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { theme, type ThemeColor } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { buildPlaceChipStrip } from '@/modules/map/lib/placeChips'
import { getPlaceIconMeta } from '@/modules/map/lib/placeIcons'
import { usePlaceStore, type Place } from '@/modules/map/store/placeStore'

function PlaceChipButton({
  icon: IconComponent,
  iconColor,
  label,
  accessibilityLabel,
  privacyActive = false,
  onPress,
}: {
  icon: Icon
  iconColor: ThemeColor
  label: string
  accessibilityLabel?: string
  privacyActive?: boolean
  onPress: () => void
}) {
  const styles = useStyles()
  return (
    <Touchable
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={onPress}
      style={styles.chip}
    >
      <IconComponent size={14} color={iconColor} weight="duotone" />
      <Text variant="detail" weight="700" numberOfLines={1}>
        {label}
      </Text>
      {privacyActive ? (
        <ShieldCheckIcon size={13} color={theme.palette.green.color} weight="duotone" />
      ) : null}
    </Touchable>
  )
}

export function MapSearchPlaceStrip({
  query,
  onSelectPlace,
  onManagePlaces,
}: {
  query: string
  onSelectPlace: (place: Place) => void
  onManagePlaces: () => void
}) {
  const styles = useStyles()
  const scrollRef = useRef<ScrollView>(null)
  const places = usePlaceStore((s) => s.places)
  const loaded = usePlaceStore((s) => s.loaded)
  const load = usePlaceStore((s) => s.load)
  const strip = useMemo(() => buildPlaceChipStrip(places, query), [places, query])

  useEffect(() => {
    if (!loaded) void load()
  }, [loaded, load])

  useEffect(() => {
    scrollRef.current?.scrollTo({ x: 0, animated: false })
  }, [query])

  if (strip.places.length === 0) return null

  return (
    <ScrollView
      ref={scrollRef}
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
    >
      {strip.places.map((place) => {
        const meta = getPlaceIconMeta(place.icon)
        return (
          <PlaceChipButton
            key={place.id}
            icon={meta.icon}
            iconColor={meta.color}
            label={place.name}
            accessibilityLabel={
              place.privacyZoneEnabled ? `${place.name}, privacy zone on` : place.name
            }
            privacyActive={place.privacyZoneEnabled}
            onPress={() => onSelectPlace(place)}
          />
        )
      })}
      {strip.showManage ? (
        <PlaceChipButton
          icon={GearSixIcon}
          iconColor={theme.neutral.textSecondary}
          label="Manage"
          accessibilityLabel="Manage places"
          onPress={onManagePlaces}
        />
      ) : null}
    </ScrollView>
  )
}

const useStyles = createThemedStyles((t) => ({
  row: {
    gap: 8,
    paddingHorizontal: 2,
  },
  chip: {
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: t.alpha(t.neutral.textSecondary, 0.3),
    backgroundColor: t.alpha(t.neutral.surfaceDeep, 0.85),
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 10,
    paddingRight: 12,
  },
}))
