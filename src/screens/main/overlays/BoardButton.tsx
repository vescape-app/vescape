import { SirenIcon, SlidersHorizontalIcon } from 'phosphor-react-native'
import { Fragment, use, useCallback, useMemo, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated'
import type { BoardQuickControl } from 'vescape-core'

import { IconButton } from '@/components/base/IconButton'
import { Text } from '@/components/base/Text'
import { IconButtonExtension } from '@/components/controls/IconButtonExtension'
import { theme } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { BoardLightsControl } from '@/modules/board/components/BoardLightsControl'
import { useTiltReadout } from '@/modules/board/hooks/useTiltReadout'
import { canRunFirmwareCommand } from '@/modules/board/lib/boardLinkIntegrity'
import { orderPinnedBoardControls } from '@/modules/board/lib/pinnedBoardControls'
import { useBleStore } from '@/modules/board/store/bleStore'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import { PinnedTuneControl } from '@/modules/tune/components/PinnedTuneControl'
import { useBoardTuneProfiles } from '@/modules/tune/hooks/useBoardTuneProfiles'
import { MapRevealPanContext } from '@/screens/main/map/MapRevealGesture'
import { PinnedLegalControl, PinnedMoveControl } from '@/screens/main/overlays/BoardButtonControls'
import { PinnedTiltControl } from '@/screens/main/overlays/PinnedTiltControl'
import { DASHBOARD_CONTROL_WIDTH } from './dashboardControlLayout'

const RESET_HINT_HEIGHT = 34

interface BoardButtonProps {
  maxHeight: number
  onPress: () => void
  onControlGestureChange?: (active: boolean) => void
}

function BoardMenuButton({
  showLegal,
  showTilt,
  onPress,
}: {
  showLegal: boolean
  showTilt: boolean
  onPress: () => void
}) {
  const tilt = useTiltReadout({ enabled: showTilt && !showLegal })
  const tiltTakeover = tilt ? { accent: theme.palette.sky.color, readout: tilt } : null

  return (
    <IconButton
      testID="board-button"
      icon={SlidersHorizontalIcon}
      size="lg"
      takeover={showLegal ? { icon: SirenIcon, accent: theme.status.error.color } : tiltTakeover}
      accessibilityLabel={
        tilt ? `Tilt ${tilt.value}${tilt.caption ? `, ${tilt.caption} left` : ''}` : undefined
      }
      onPress={onPress}
    />
  )
}

export function BoardButton({ maxHeight, onPress, onControlGestureChange }: BoardButtonProps) {
  const neutral = useResolvedNeutralColors()
  const [gestureLocked, setGestureLocked] = useState(false)
  const [resetHintY, setResetHintY] = useState<number | null>(null)
  const hintAnchor = useRef<View>(null)
  const mapRevealPan = use(MapRevealPanContext)

  const pinnedBoardControls = useSettingsStore((state) => state.pinnedBoardControls)
  const activeBoard = useBoardStore((state) =>
    state.boards.find((board) => board.id === state.activeBoardId),
  )
  const boardConnected = useBleStore((state) => state.status === 'connected')
  const linkIntegrity = useBleStore((state) => state.linkIntegrity)
  const quickControlsEnabled = boardConnected && canRunFirmwareCommand(linkIntegrity)

  const tunePinned = pinnedBoardControls.includes('tune')
  const { profiles, activeProfile, selectProfile } = useBoardTuneProfiles({ enabled: tunePinned })

  const handleGestureActiveChange = useCallback(
    (active: boolean) => {
      setGestureLocked(active)
      onControlGestureChange?.(active)
    },
    [onControlGestureChange],
  )

  const orderedControls = useMemo(
    () => orderPinnedBoardControls(pinnedBoardControls),
    [pinnedBoardControls],
  )
  const lightControls = orderedControls.filter(
    (control) => control === 'main-lights' || control === 'headlight',
  )
  const sections = orderedControls.filter(
    (control) => control !== 'headlight' || lightControls.length === 1,
  )
  const fullWidth = tunePinned || lightControls.length > 0 || orderedControls.includes('move')

  const legalModeActive = activeBoard?.legalMode?.enabled ?? false
  const dividerColor = theme.alpha(neutral.border, 0.6)

  const renderControl = (control: BoardQuickControl) => {
    switch (control) {
      case 'tune':
        return (
          <PinnedTuneControl
            size={DASHBOARD_CONTROL_WIDTH}
            profiles={profiles}
            activeProfileId={activeProfile?.id ?? null}
            onSelectProfile={selectProfile}
          />
        )
      case 'main-lights':
      case 'headlight':
        return (
          <BoardLightsControl
            enabled={quickControlsEnabled}
            compactSize={DASHBOARD_CONTROL_WIDTH}
            controls={lightControls}
          />
        )
      case 'tilt':
        return (
          <PinnedTiltControl
            onGestureActiveChange={handleGestureActiveChange}
            hintAnchor={hintAnchor}
            onResetHintChange={setResetHintY}
          />
        )
      case 'move':
        return <PinnedMoveControl onGestureActiveChange={handleGestureActiveChange} />
      case 'legal':
        return <PinnedLegalControl />
    }
  }

  return (
    <View ref={hintAnchor} collapsable={false}>
      <IconButtonExtension
        testID="board-pinned-extension"
        maxHeight={maxHeight}
        horizontalPadding={fullWidth ? 0 : undefined}
        edgePadding={0}
        scrollEnabled={!gestureLocked}
        overflowBlocksGesture={mapRevealPan}
        extension={
          sections.length > 0 ? (
            <>
              {sections.map((control, index) => (
                <Fragment key={control === 'headlight' ? 'main-lights' : control}>
                  {index > 0 ? (
                    <View style={[styles.divider, { backgroundColor: dividerColor }]} />
                  ) : null}
                  {renderControl(control)}
                </Fragment>
              ))}
            </>
          ) : null
        }
      >
        <BoardMenuButton
          showLegal={legalModeActive && !orderedControls.includes('legal')}
          showTilt={!orderedControls.includes('tilt')}
          onPress={onPress}
        />
      </IconButtonExtension>
      {resetHintY != null && (
        <Animated.View
          pointerEvents="none"
          testID="pinned-tilt-reset-hint"
          entering={FadeIn.duration(140)}
          exiting={FadeOut.duration(240)}
          style={[styles.resetHint, { top: resetHintY - RESET_HINT_HEIGHT / 2 }]}
        >
          <Text style={styles.resetHintText}>Double-tap to reset</Text>
        </Animated.View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  resetHint: {
    position: 'absolute',
    right: DASHBOARD_CONTROL_WIDTH + 10,
    width: 140,
    minHeight: RESET_HINT_HEIGHT,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 10,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.palette.amber.border,
    backgroundColor: theme.control.background,
  },
  resetHintText: {
    color: theme.palette.amber.text,
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
  divider: {
    height: 1,
    width: '68%',
    marginVertical: 2,
  },
})
