import { SirenIcon, SlidersHorizontalIcon } from 'phosphor-react-native'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, useWindowDimensions, View } from 'react-native'
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { BoardQuickControl } from 'vescape-core'

import { IconButton } from '@/components/base/IconButton'
import { Text } from '@/components/base/Text'
import { IconButtonExtension } from '@/components/controls/IconButtonExtension'
import { theme } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { BoardLightsControl } from '@/modules/board/components/BoardLightsControl'
import { canRunFirmwareCommand } from '@/modules/board/lib/boardLinkIntegrity'
import { orderPinnedBoardControls } from '@/modules/board/lib/pinnedBoardControls'
import { useBleStore } from '@/modules/board/store/bleStore'
import { useBoardConfigFields } from '@/modules/board/store/boardConfigValuesStore'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import { PinnedTuneControl } from '@/modules/tune/components/PinnedTuneControl'
import { useReloadEmptyProfilesOnConfig } from '@/modules/tune/hooks/useTuneScreenData'
import { tuneCompatibilityVersion } from '@/modules/tune/lib/tuneCompatibility'
import { isCompatibleProfile } from '@/modules/tune/store/tuneProfileHelpers'
import { useTuneProfileStore } from '@/modules/tune/store/tuneProfileStore'
import { PinnedLegalControl, PinnedMoveControl } from '@/screens/main/overlays/BoardButtonControls'
import { PinnedTiltControl } from '@/screens/main/overlays/PinnedTiltControl'
import { DASHBOARD_CONTROL_WIDTH } from './dashboardControlLayout'

const TOP_BAR_CLEARANCE = 84
const MIN_EXTENSION_HEIGHT = 140
const RESET_HINT_HEIGHT = 34

interface BoardButtonProps {
  buttonBottom: number
  weatherClearance: number
  onPress: () => void
  onControlGestureChange?: (active: boolean) => void
}

export function BoardButton({
  buttonBottom,
  weatherClearance,
  onPress,
  onControlGestureChange,
}: BoardButtonProps) {
  const { height: windowHeight } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const neutral = useResolvedNeutralColors()
  const [gestureLocked, setGestureLocked] = useState(false)
  const [resetHintY, setResetHintY] = useState<number | null>(null)
  const hintAnchor = useRef<View>(null)

  const pinnedBoardControls = useSettingsStore((state) => state.pinnedBoardControls)
  const activeBoardId = useBoardStore((state) => state.activeBoardId)
  const activeBoard = useBoardStore((state) =>
    state.boards.find((board) => board.id === state.activeBoardId),
  )
  const storedBoardConfig = useBoardConfigFields(activeBoardId ?? undefined)
  const tuneCompatibility =
    storedBoardConfig?.refloatBaseVersion ?? activeBoard?.link?.refloatBaseVersion ?? null

  const activeProfile = useTuneProfileStore((state) => state.activeProfile)
  const profiles = useTuneProfileStore((state) => state.profiles)
  const profileBoardId = useTuneProfileStore((state) => state.activeBoardId)
  const profileCompatibility = useTuneProfileStore((state) => state.refloatBaseVersion)
  const loadProfiles = useTuneProfileStore((state) => state.loadProfiles)
  const setActiveProfile = useTuneProfileStore((state) => state.setActiveProfile)

  const boardConnected = useBleStore((state) => state.status === 'connected')
  const linkIntegrity = useBleStore((state) => state.linkIntegrity)
  const quickControlsEnabled = boardConnected && canRunFirmwareCommand(linkIntegrity)

  const tunePinned = pinnedBoardControls.includes('tune')
  const profilesLoadedForBoard =
    activeBoardId != null &&
    profileBoardId === activeBoardId &&
    tuneCompatibilityVersion(profileCompatibility) === tuneCompatibilityVersion(tuneCompatibility)
  const profilesForBoard = useMemo(
    () =>
      profilesLoadedForBoard
        ? profiles.filter((profile) =>
            isCompatibleProfile(profile, activeBoardId, tuneCompatibility),
          )
        : [],
    [activeBoardId, profiles, profilesLoadedForBoard, tuneCompatibility],
  )
  const activeProfileForBoard =
    profilesLoadedForBoard &&
    activeProfile != null &&
    isCompatibleProfile(activeProfile, activeBoardId, tuneCompatibility)
      ? activeProfile
      : null

  const reloadBoardProfiles = useCallback(
    (boardId: string) => {
      // intentional-suppression: board profile load failure is handled by tune store
      void loadProfiles(boardId, tuneCompatibility).catch(() => undefined)
    },
    [loadProfiles, tuneCompatibility],
  )

  useEffect(() => {
    if (tunePinned && activeBoardId) reloadBoardProfiles(activeBoardId)
  }, [activeBoardId, reloadBoardProfiles, tunePinned])

  useReloadEmptyProfilesOnConfig(
    tunePinned ? activeBoardId : null,
    storedBoardConfig?.capturedAtMs ?? null,
    profilesForBoard.length > 0,
    reloadBoardProfiles,
  )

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
  const legalPinned = orderedControls.includes('legal')
  const showSirenOnButton = legalModeActive && !legalPinned
  const maxHeight = Math.max(
    weatherClearance > 0 ? DASHBOARD_CONTROL_WIDTH : MIN_EXTENSION_HEIGHT,
    windowHeight -
      insets.top -
      TOP_BAR_CLEARANCE -
      buttonBottom -
      DASHBOARD_CONTROL_WIDTH -
      weatherClearance,
  )
  const dividerColor = theme.alpha(neutral.border, 0.6)

  const renderControl = (control: BoardQuickControl) => {
    switch (control) {
      case 'tune':
        return (
          <PinnedTuneControl
            size={DASHBOARD_CONTROL_WIDTH}
            profiles={profilesForBoard}
            activeProfileId={activeProfileForBoard?.id ?? null}
            onSelectProfile={setActiveProfile}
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
        <IconButton
          testID="board-button"
          icon={showSirenOnButton ? SirenIcon : SlidersHorizontalIcon}
          size="lg"
          accent={showSirenOnButton ? theme.status.error.color : undefined}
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
