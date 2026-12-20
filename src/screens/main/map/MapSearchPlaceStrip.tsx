import { GearSixIcon, type Icon } from 'phosphor-react-native'
import { useEffect, useMemo } from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'

import { Text } from '@/components/base/Text'
import { theme, type ThemeColor } from '@/constants/theme'
import { useResolvedAccentColors, useResolvedNeutralColors } from '@/hooks/useTheme'
import { buildPlaceChipStrip } from '@/modules/map/lib/placeChips'
import { getPlaceIconMeta } from '@/modules/map/lib/placeIcons'
import { defaultPlaceIcon, usePlaceStore, type Place } from '@/modules/map/store/placeStore'

function PlaceChipButton({
  icon: IconComponent,
  iconColor,
  label,
  accessibilityLabel,
  dashed = false,
  privacyRing = false,
  onPress,
}: {
  icon: Icon
  iconColor: ThemeColor
  label: string
  accessibilityLabel?: string
  dashed?: boolean
  privacyRing?: boolean
  onPress: () => void
}) {
  const neutral = useResolvedNeutralColors()
  const accents = useResolvedAccentColors()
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
      <View
        style={[
          styles.iconRing,
          privacyRing && { borderColor: theme.alpha(accents.green.color, 0.7) },
        ]}
      >
        <IconComponent size={14} color={iconColor} weight="duotone" />
      </View>
      <Text
        style={[styles.label, { color: dashed ? neutral.textMuted : neutral.textPrimary }]}
        numberOfLines={1}
      >
        {label}
      </Text>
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
  const places = usePlaceStore((s) => s.places)
  const loaded = usePlaceStore((s) => s.loaded)
  const load = usePlaceStore((s) => s.load)
  const strip = useMemo(() => buildPlaceChipStrip(places, query), [places, query])

  useEffect(() => {
    if (!loaded) void load()
  }, [loaded, load])

  if (strip.chips.length === 0) return null

  return (
    <ScrollView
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
                ? `${chip.place.name}, Privacy Zone on`
                : chip.place.name
            }
            privacyRing={chip.place.privacyZoneEnabled}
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
    paddingLeft: 5,
    paddingRight: 14,
  },
  chipDashed: {
    borderStyle: 'dashed',
  },
  iconRing: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1.5,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.55,
  },
})
