import { useState } from 'react'
import { View } from 'react-native'
import { CaretRightIcon, PencilSimpleIcon } from 'phosphor-react-native'

import { InlineError } from '@/components/base/InlineError'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { SurfaceProvider, useSurfaceColors } from '@/components/controls/surface'
import { EdgeDrawer } from '@/components/overlays/EdgeDrawer'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { useAsyncAction } from '@/hooks/useAsyncAction'
import { AnimatedBoardPreview } from '@/modules/board/components/add-board-wizard/AnimatedBoardPreview'
import { BoardColorPicker } from '@/modules/board/components/add-board-wizard/BoardColorPicker'
import { RailBrandPills, RailGrid } from '@/modules/board/components/RailPicker'
import { BOARD_HUE } from '@/modules/board/constants/boardHue'
import type { RailBrand } from '@/modules/board/lib/boardPresets'
import { railColorOption, type RailColorId } from '@/modules/board/lib/railColor'
import { railPreset, type RailId } from '@/modules/board/lib/railPresets'

export function BoardAppearanceEditorSheet({
  visible,
  railId,
  railColorId,
  onRequestClose,
  onClosed,
  onSave,
}: {
  visible: boolean
  railId?: string
  railColorId?: string
  onRequestClose: () => void
  onClosed: () => void
  onSave: (railId: RailId, railColorId: RailColorId) => Promise<void>
}) {
  const styles = useStyles()
  const controlColors = useSurfaceColors('control')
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
      onBack={railPage ? () => setRailPage(false) : undefined}
      beforeClose={async () => !pending}
      onRequestClose={onRequestClose}
      onClosed={() => {
        setRailPage(false)
        clearError()
        onClosed()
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
          <Touchable
            feedback="control"
            style={styles.railButton}
            onPress={() => {
              setBrand(null)
              setRailPage(true)
            }}
          >
            <SurfaceProvider surface="control">
              <View style={styles.railText}>
                <Text variant="hint" tone="muted" weight="600">
                  Change rail model
                </Text>
                <Text variant="heading">{railPreset(selectedRail).label}</Text>
              </View>
              <CaretRightIcon size={18} color={controlColors.textMuted} />
            </SurfaceProvider>
          </Touchable>
        </View>
      )}
    </EdgeDrawer>
  )
}

function validColorId(value?: string): RailColorId {
  return railColorOption(value).id
}

const useStyles = createThemedStyles((t) => ({
  content: { gap: 24, paddingHorizontal: 16, paddingBottom: 24 },
  preview: { height: 155, alignItems: 'center', justifyContent: 'center' },
  railButton: {
    minHeight: 76,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    borderWidth: 1,
    borderRadius: 12,
    borderColor: t.neutral.border,
    backgroundColor: t.control.background,
  },
  railText: { flex: 1, gap: 4 },
}))
