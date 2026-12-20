import { GearSixIcon, ShieldCheckIcon, type Icon } from 'phosphor-react-native'
import { useEffect, useMemo, useRef } from 'react'
import { Pressable, ScrollView, StyleSheet } from 'react-native'

import { Text } from '@/components/base/Text'
import { theme, type ThemeColor } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { buildPlaceChipStrip } from '@/modules/map/lib/placeChips'
import { getPlaceIconMeta } from '@/modules/map/lib/placeIcons'
import { defaultPlaceIcon, usePlaceStore, type Place } from '@/modules/map/store/placeStore'

function PlaceChipButton({
  icon: IconComponent,
  iconColor,
  label,
  accessibilityLabel,
  dashed = false,
  privacyActive = false,
  onPress,
}: {
  icon: Icon
  iconColor: ThemeColor
  label: string
  accessibilityLabel?: string
  dashed?: boolean
  privacyActive?: boolean
  onPress: () => void
}) {
  const neutral = useResolvedNeutralColors()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: theme.alpha(neutral.surfaceDeep, 0.85),
          borderColor: theme.alpha(neutral.textSecondary, dashed ? 0.6 : 0.3),
        },
        dashed && styles.chipDashed,
        pressed && styles.pressed,
      ]}
    >
      <IconComponent size={14} color={iconColor} weight="duotone" />
      <Text
        style={[styles.label, { color: dashed ? neutral.textMuted : neutral.textPrimary }]}
        numberOfLines={1}
      >
        {label}
      </Text>
      {privacyActive ? (
        <ShieldCheckIcon size={13} color={theme.palette.green.color} weight="duotone" />
      ) : null}
    </Pressable>
  )
}

export function MapSearchPlaceStrip({
  query,
  onSelectPlace,
  onSetPreset,
  onManagePlaces,
}: {
  query: string
  onSelectPlace: (place: Place) => void
  onSetPreset: (preset: 'home' | 'work') => void
  onManagePlaces: () => void
}) {
  const neutral = useResolvedNeutralColors()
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

  if (strip.chips.length === 0) return null

  return (
    <ScrollView
      ref={scrollRef}
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
    >
      {strip.chips.map((chip) => {
        if (chip.kind === 'unsetPreset') {
          return (
            <PlaceChipButton
              key={`preset-${chip.preset}`}
              icon={getPlaceIconMeta(defaultPlaceIcon(chip.preset)).icon}
              iconColor={neutral.textMuted}
              label={chip.label}
              dashed
              onPress={() => onSetPreset(chip.preset)}
            />
          )
        }
        const meta = getPlaceIconMeta(chip.place.icon)
        return (
          <PlaceChipButton
            key={chip.place.id}
            icon={meta.icon}
            iconColor={meta.color}
            label={chip.place.name}
            accessibilityLabel={
              chip.place.privacyZoneEnabled
                ? `${chip.place.name}, privacy zone on`
                : chip.place.name
            }
            privacyActive={chip.place.privacyZoneEnabled}
            onPress={() => onSelectPlace(chip.place)}
          />
        )
      })}
      {strip.showManage ? (
        <PlaceChipButton
          icon={GearSixIcon}
          iconColor={neutral.textSecondary}
          label="Manage"
          accessibilityLabel="Manage places"
          onPress={onManagePlaces}
        />
      ) : null}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  row: {
    gap: 8,
    paddingHorizontal: 2,
  },
  chip: {
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 10,
    paddingRight: 12,
  },
  chipDashed: {
    borderStyle: 'dashed',
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.55,
  },
})
