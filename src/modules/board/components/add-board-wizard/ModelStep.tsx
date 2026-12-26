import { useMemo, useState } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import { CheckIcon, MagnifyingGlassIcon, WrenchIcon } from 'phosphor-react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { SCROLL_TOP_FADE_HEIGHT, ScrollTopFade } from '@/components/base/ScrollTopFade'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { SearchInput } from '@/components/forms/SearchInput'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { theme } from '@/constants/theme'
import { useResolvedColor } from '@/hooks/useTheme'
import { BoardModelPreview } from '@/modules/board/components/BoardModelPreview'
import { BrandPills } from '@/modules/board/components/BrandPills'
import { BOARD_HUE } from '@/modules/board/constants/boardHue'
import {
  BOARD_PRESET_BRANDS,
  boardPresetBattery,
  boardPresetTab,
  listBoardPresets,
  searchBoardPresets,
  type BoardPreset,
  type BoardPresetBrand,
} from '@/modules/board/lib/boardPresets'

export function ModelStep({
  selectedId,
  onSelect,
  onCustomBuild,
}: {
  selectedId: string | null
  onSelect: (id: string) => void
  onCustomBuild: () => void
}) {
  const { bottom } = useSafeAreaInsets()
  const [query, setQuery] = useState('')
  const [brand, setBrand] = useState<BoardPresetBrand | null>(() => boardPresetTab(selectedId))
  const results = useMemo(() => searchBoardPresets(query), [query])
  const presets = results ?? listBoardPresets(brand)
  const filtering = results !== null || brand !== null
  const customBuild = (
    <SettingsCard>
      <SettingsRow
        icon={WrenchIcon}
        iconColor={BOARD_HUE.color}
        label="Custom build"
        hint="Not in the list? Choose rails and battery yourself"
        onPress={onCustomBuild}
        testID="add-board-model-custom"
      />
    </SettingsCard>
  )

  return (
    <View style={styles.fill}>
      <View style={styles.filters}>
        <SearchInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search boards"
          testID="add-board-model-search"
        />
        {results ? null : (
          <BrandPills
            brands={BOARD_PRESET_BRANDS}
            brand={brand}
            onChange={setBrand}
            noBrandLabel="Popular"
            color={BOARD_HUE}
            testIDPrefix="add-board-brand"
          />
        )}
      </View>
      <View style={styles.fill}>
        <ScrollTopFade />
        <ScrollView
          contentContainerStyle={[styles.list, { paddingBottom: bottom + 16 }]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
        >
          {filtering ? null : customBuild}
          {presets.length === 0 ? (
            <NoMatch />
          ) : (
            <SettingsCard>
              {presets.map((preset) => (
                <ModelRow
                  key={preset.id}
                  preset={preset}
                  selected={preset.id === selectedId}
                  onPress={() => onSelect(preset.id)}
                />
              ))}
            </SettingsCard>
          )}
          {filtering ? customBuild : null}
        </ScrollView>
      </View>
    </View>
  )
}

function ModelRow({
  preset,
  selected,
  onPress,
}: {
  preset: BoardPreset
  selected: boolean
  onPress: () => void
}) {
  const accent = useResolvedColor(BOARD_HUE.color)
  return (
    <Touchable
      feedback="row"
      onPress={onPress}
      selected={selected}
      testID={`add-board-model-${preset.id}`}
      style={styles.row}
    >
      <View style={styles.drawing}>
        <BoardModelPreview
          railId={preset.railId}
          color={selected ? BOARD_HUE.color : theme.neutral.textSecondary}
          size={76}
          simple
        />
      </View>
      <View style={styles.rowText}>
        <Text variant="label">{preset.name}</Text>
        <Text variant="hint" tone="secondary">
          {preset.brand}, {boardPresetBattery(preset)}
        </Text>
      </View>
      {selected ? <CheckIcon size={18} color={accent} weight="bold" /> : null}
    </Touchable>
  )
}

function NoMatch() {
  const accent = useResolvedColor(BOARD_HUE.color)
  return (
    <View style={styles.empty}>
      <MagnifyingGlassIcon size={28} color={accent} weight="duotone" />
      <Text variant="heading" style={styles.emptyTitle}>
        No board matches
      </Text>
      <Text variant="hint" tone="secondary">
        Try another name, or set it up as a custom build
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  filters: { gap: 12, paddingHorizontal: 16, paddingTop: 16 },
  list: { gap: 12, paddingHorizontal: 16, paddingTop: SCROLL_TOP_FADE_HEIGHT },
  row: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  drawing: { height: 40, justifyContent: 'center', overflow: 'hidden' },
  rowText: { flex: 1, gap: 2 },
  empty: { alignItems: 'center', gap: 4, paddingTop: 20, paddingBottom: 12 },
  emptyTitle: {
    marginTop: 4,
  },
})
