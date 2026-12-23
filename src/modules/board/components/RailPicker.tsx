import { Pressable, StyleSheet, View } from 'react-native'

import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import { useResolvedColor, useResolvedNeutralColors } from '@/hooks/useTheme'
import { BoardModelPreview } from '@/modules/board/components/BoardModelPreview'
import { BrandPills } from '@/modules/board/components/BrandPills'
import { BOARD_HUE } from '@/modules/board/constants/boardHue'
import {
  CUSTOM_RAIL_BRANDS,
  CUSTOM_RAIL_OPTIONS,
  type CustomRailOption,
  type RailBrand,
} from '@/modules/board/lib/boardPresets'
import type { RailId } from '@/modules/board/lib/railPresets'

export function RailBrandPills({
  brand,
  onChange,
}: {
  brand: RailBrand | null
  onChange: (brand: RailBrand | null) => void
}) {
  return (
    <View style={styles.pills}>
      <BrandPills
        brands={CUSTOM_RAIL_BRANDS}
        brand={brand}
        onChange={onChange}
        color={BOARD_HUE}
        testIDPrefix="rail-brand"
      />
    </View>
  )
}

export function RailGrid({
  brand,
  railId,
  onSelect,
}: {
  brand: RailBrand | null
  railId: RailId
  onSelect: (railId: RailId) => void
}) {
  return (
    <View style={styles.grid}>
      {CUSTOM_RAIL_OPTIONS.filter((option) => brand === null || option.brand === brand).map(
        (option) => (
          <RailTile
            key={option.id}
            option={option}
            selected={option.railId === railId}
            onPress={() => onSelect(option.railId)}
          />
        ),
      )}
    </View>
  )
}

function RailTile({
  option,
  selected,
  onPress,
}: {
  option: CustomRailOption
  selected: boolean
  onPress: () => void
}) {
  const neutral = useResolvedNeutralColors()
  const accent = useResolvedColor(BOARD_HUE.color)
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityLabel={option.name}
      accessibilityState={{ selected }}
      style={({ pressed }) => [
        styles.tile,
        {
          borderColor: selected ? accent : neutral.border,
          backgroundColor: pressed ? neutral.surface : neutral.surfaceDeep,
        },
      ]}
    >
      <View style={styles.drawing}>
        <BoardModelPreview
          railId={option.railId}
          color={selected ? BOARD_HUE.color : theme.neutral.textSecondary}
          size={118}
          simple
        />
      </View>
      <Text style={[styles.name, selected && { color: accent }]} numberOfLines={1}>
        {option.name}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  pills: { paddingHorizontal: 4, paddingBottom: 10 },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 10,
    paddingHorizontal: 4,
    paddingBottom: 12,
  },
  tile: {
    width: '48.5%',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 8,
    paddingVertical: 12,
    borderWidth: 1,
    borderRadius: 12,
  },
  drawing: { height: 54, justifyContent: 'center', overflow: 'hidden' },
  name: { color: theme.neutral.textPrimary, fontSize: 14, fontWeight: '700' },
})
