import { useState, type RefObject } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { CaretRightIcon, PencilSimpleIcon } from 'phosphor-react-native'

import { InlineError } from '@/components/base/InlineError'
import { Text } from '@/components/base/Text'
import { EdgeDrawer } from '@/components/overlays/EdgeDrawer'
import { theme } from '@/constants/theme'
import { useAsyncAction } from '@/hooks/useAsyncAction'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { AnimatedBoardPreview } from '@/modules/board/components/add-board-wizard/AnimatedBoardPreview'
import { BoardColorPicker } from '@/modules/board/components/add-board-wizard/BoardColorPicker'
import { RailBrandPills, RailGrid } from '@/modules/board/components/RailPicker'
import { BOARD_HUE } from '@/modules/board/constants/boardHue'
import type { RailBrand } from '@/modules/board/lib/boardPresets'
import { railColorOption, type RailColorId } from '@/modules/board/lib/railColor'
import { railPreset, type RailId } from '@/modules/board/lib/railPresets'

export function BoardAppearanceEditorSheet({
  visible,
  triggerRef,
  railId,
  railColorId,
  onClose,
  onSave,
}: {
  visible: boolean
  triggerRef: RefObject<View | null>
  railId?: string
  railColorId?: string
  onClose: () => void
  onSave: (railId: RailId, railColorId: RailColorId) => Promise<void>
}) {
  const neutral = useResolvedNeutralColors()
  const selectedRail = railPreset(railId).id
  const selectedColor = validColorId(railColorId)
  const [railPage, setRailPage] = useState(false)
  const [brand, setBrand] = useState<RailBrand | null>(null)
  const { run, pending, error, clearError } = useAsyncAction()

  const select = (rail: RailId, color: RailColorId) => {
    if (pending) return
    setRailPage(false)
    if (rail === selectedRail && color === selectedColor) return
    void run(
      () => onSave(rail, color),
      'Could not save board appearance. Select it again to retry.',
    )
  }

  return (
    <EdgeDrawer
      visible={visible}
      triggerRef={triggerRef}
      onBack={railPage ? () => setRailPage(false) : undefined}
      beforeClose={async () => !pending}
      onClose={() => {
        setRailPage(false)
        clearError()
        onClose()
      }}
      title={railPage ? 'Rails' : 'Board appearance'}
      icon={PencilSimpleIcon}
      iconColor={BOARD_HUE.color}
      contentPageKey={railPage ? `rails:${brand ?? ''}` : 'appearance'}
      stickyHeader={railPage ? <RailBrandPills brand={brand} onChange={setBrand} /> : undefined}
    >
      {railPage ? (
        <RailGrid
          brand={brand}
          railId={selectedRail}
          onSelect={(rail) => select(rail, selectedColor)}
        />
      ) : (
        <View style={styles.content} pointerEvents={pending ? 'none' : 'auto'}>
          <View style={styles.preview}>
            <AnimatedBoardPreview railId={selectedRail} railColorId={selectedColor} size={220} />
          </View>
          <BoardColorPicker
            railColorId={selectedColor}
            onRailColorChange={(color) => select(selectedRail, color)}
          />
          <InlineError message={error} align="center" />
          <Pressable
            style={[styles.railButton, { borderColor: neutral.border }]}
            onPress={() => {
              setBrand(null)
              setRailPage(true)
            }}
            accessibilityRole="button"
          >
            <View style={styles.railText}>
              <Text style={styles.railLabel}>Change rail model</Text>
              <Text style={styles.railValue}>{railPreset(selectedRail).label}</Text>
            </View>
            <CaretRightIcon size={18} color={theme.neutral.textMuted} />
          </Pressable>
        </View>
      )}
    </EdgeDrawer>
  )
}

function validColorId(value?: string): RailColorId {
  return railColorOption(value).id
}

const styles = StyleSheet.create({
  content: { gap: 24, paddingHorizontal: 16, paddingBottom: 24 },
  preview: { height: 155, alignItems: 'center', justifyContent: 'center' },
  railButton: {
    minHeight: 76,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    borderWidth: 1,
    borderRadius: 12,
    backgroundColor: theme.control.background,
  },
  railText: { flex: 1, gap: 4 },
  railLabel: { color: theme.control.textMuted, fontSize: 12, fontWeight: '600' },
  railValue: { color: theme.control.text, fontSize: 16, fontWeight: '700' },
})
