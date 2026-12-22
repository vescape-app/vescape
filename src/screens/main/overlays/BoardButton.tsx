import { SirenIcon, SlidersHorizontalIcon } from 'phosphor-react-native'
import { Fragment, use, useCallback, useMemo, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { Easing, FadeIn, FadeOut } from 'react-native-reanimated'
import type { BoardQuickControl } from 'vescape-core'

import { IconButton } from '@/components/base/IconButton'
import { Text } from '@/components/base/Text'
import { IconButtonExtension } from '@/components/controls/IconButtonExtension'
import { theme } from '@/constants/theme'
import { pressHaptic } from '@/helpers/haptics'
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
import { PinnedTiltControl, type PinnedTiltHint } from '@/screens/main/overlays/PinnedTiltControl'
import { DASHBOARD_CONTROL_WIDTH } from './dashboardControlLayout'

const TILT_HINT_HEIGHT = 28
const TILT_HINT_FADE_OUT_MS = 1_800
const TILT_HINTS = {
  drag: { text: 'Drag up or down to tilt', accent: theme.palette.sky },
  reset: { text: 'Double-tap to reset', accent: theme.palette.amber },
} as const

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
      onPress={() => {
        pressHaptic()
        onPress()
      }}
    />
  )
}

export function BoardButton({ maxHeight, onPress, onControlGestureChange }: BoardButtonProps) {
  const neutral = useResolvedNeutralColors()
  const [gestureLocked, setGestureLocked] = useState(false)
  const [tiltHint, setTiltHint] = useState<PinnedTiltHint | null>(null)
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
            onTapHintChange={setTiltHint}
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
      {tiltHint && (
        <Animated.View
          pointerEvents="none"
          testID="pinned-tilt-hint"
          entering={FadeIn.duration(140)}
          exiting={FadeOut.duration(TILT_HINT_FADE_OUT_MS).easing(Easing.in(Easing.quad))}
          style={[styles.tiltHintAnchor, { top: tiltHint.centerY - TILT_HINT_HEIGHT / 2 }]}
        >
          <View
            style={[
              styles.tiltHint,
              { borderColor: theme.alpha(TILT_HINTS[tiltHint.kind].accent.color, 0.3) },
            ]}
          >
            <Text style={[styles.tiltHintText, { color: TILT_HINTS[tiltHint.kind].accent.text }]}>
              {TILT_HINTS[tiltHint.kind].text}
            </Text>
          </View>
        </Animated.View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  tiltHintAnchor: {
    position: 'absolute',
    right: DASHBOARD_CONTROL_WIDTH + 10,
    width: 176,
    alignItems: 'flex-end',
  },
  tiltHint: {
    minHeight: TILT_HINT_HEIGHT,
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderRadius: 999,
    borderWidth: 1,
    backgroundColor: theme.alpha(theme.control.background, 0.6),
  },
  tiltHintText: {
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
  divider: {
    height: 1,
    width: '68%',
    marginVertical: 2,
  },
})
