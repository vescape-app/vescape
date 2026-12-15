import { SirenIcon, SlidersHorizontalIcon } from 'phosphor-react-native'
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { StyleSheet, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { BoardQuickControl } from 'vescape-core'

import { IconButton } from '@/components/base/IconButton'
import { IconButtonExtension } from '@/components/controls/IconButtonExtension'
import { theme } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { canRunFirmwareCommand } from '@/modules/board/lib/boardLinkIntegrity'
import { visiblePinnedBoardControls } from '@/modules/board/lib/pinnedBoardControls'
import { useBleStore } from '@/modules/board/store/bleStore'
import { useBoardConfigFields } from '@/modules/board/store/boardConfigValuesStore'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import { useReloadEmptyProfilesOnConfig } from '@/modules/tune/hooks/useTuneScreenData'
import { tuneCompatibilityVersion } from '@/modules/tune/lib/tuneCompatibility'
import { isCompatibleProfile } from '@/modules/tune/store/tuneProfileHelpers'
import { useTuneProfileStore } from '@/modules/tune/store/tuneProfileStore'
import {
  PinnedLegalControl,
  PinnedLightsControl,
  PinnedMoveControl,
  PinnedTuneControl,
} from '@/screens/main/overlays/BoardButtonControls'
import { PinnedTiltControl } from '@/screens/main/overlays/PinnedTiltControl'

const BOARD_BUTTON_SIZE = 54
const TOP_BAR_CLEARANCE = 84
const MIN_EXTENSION_HEIGHT = 140

interface BoardButtonProps {
  buttonBottom: number
  onPress: () => void
  onControlGestureChange?: (active: boolean) => void
}

export function BoardButton({ buttonBottom, onPress, onControlGestureChange }: BoardButtonProps) {
  const { height: windowHeight } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const neutral = useResolvedNeutralColors()
  const [gestureLocked, setGestureLocked] = useState(false)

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

  const visibleControls = useMemo(
    () =>
      visiblePinnedBoardControls(pinnedBoardControls, {
        hasCompatibleProfiles: profilesForBoard.length > 0,
        quickControlsEnabled,
      }),
    [pinnedBoardControls, profilesForBoard.length, quickControlsEnabled],
  )

  const legalModeActive = activeBoard?.legalMode?.enabled ?? false
  const legalPinned = visibleControls.includes('legal')
  const showSirenOnButton = legalModeActive && !legalPinned
  const maxHeight = Math.max(
    MIN_EXTENSION_HEIGHT,
    windowHeight - insets.top - TOP_BAR_CLEARANCE - buttonBottom - BOARD_BUTTON_SIZE,
  )
  const dividerColor = theme.alpha(neutral.border, 0.6)

  const renderControl = (control: BoardQuickControl) => {
    switch (control) {
      case 'tune':
        return (
          <PinnedTuneControl
            profiles={profilesForBoard}
            activeProfileId={activeProfileForBoard?.id ?? null}
            onSelectProfile={setActiveProfile}
          />
        )
      case 'lights':
        return <PinnedLightsControl enabled={quickControlsEnabled} />
      case 'tilt':
        return <PinnedTiltControl onGestureActiveChange={handleGestureActiveChange} />
      case 'move':
        return <PinnedMoveControl onGestureActiveChange={handleGestureActiveChange} />
      case 'legal':
        return <PinnedLegalControl />
    }
  }

  return (
    <IconButtonExtension
      testID="board-pinned-extension"
      maxHeight={maxHeight}
      scrollEnabled={!gestureLocked}
      extension={
        visibleControls.length > 0 ? (
          <>
            {visibleControls.map((control, index) => (
              <Fragment key={control}>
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
  )
}

const styles = StyleSheet.create({
  divider: {
    height: 1,
    width: '68%',
    marginVertical: 2,
  },
})
