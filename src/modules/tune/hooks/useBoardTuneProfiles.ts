import { useCallback, useEffect, useMemo } from 'react'

import { useBoardConfigFields } from '@/modules/board/store/boardConfigValuesStore'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { useReloadEmptyProfilesOnConfig } from '@/modules/tune/hooks/useTuneScreenData'
import { tuneCompatibilityVersion } from '@/modules/tune/lib/tuneCompatibility'
import { isCompatibleProfile } from '@/modules/tune/store/tuneProfileHelpers'
import { useTuneProfileStore } from '@/modules/tune/store/tuneProfileStore'

export function useBoardTuneProfiles({ enabled = true }: { enabled?: boolean } = {}) {
  const activeBoardId = useBoardStore((state) => state.activeBoardId)
  const storedBoardConfig = useBoardConfigFields(activeBoardId ?? undefined)
  const linkRefloatBaseVersion = useBoardStore(
    (state) =>
      state.boards.find((board) => board.id === state.activeBoardId)?.link?.refloatBaseVersion ??
      null,
  )
  const tuneCompatibility = storedBoardConfig?.refloatBaseVersion ?? linkRefloatBaseVersion
  const storeActiveProfile = useTuneProfileStore((state) => state.activeProfile)
  const storeProfiles = useTuneProfileStore((state) => state.profiles)
  const loading = useTuneProfileStore((state) => state.loading)
  const profileBoardId = useTuneProfileStore((state) => state.activeBoardId)
  const profileCompatibility = useTuneProfileStore((state) => state.refloatBaseVersion)
  const loadProfiles = useTuneProfileStore((state) => state.loadProfiles)
  const selectProfile = useTuneProfileStore((state) => state.setActiveProfile)

  const loadedForBoard =
    activeBoardId != null &&
    profileBoardId === activeBoardId &&
    tuneCompatibilityVersion(profileCompatibility) === tuneCompatibilityVersion(tuneCompatibility)
  const profiles = useMemo(
    () =>
      loadedForBoard
        ? storeProfiles.filter((profile) =>
            isCompatibleProfile(profile, activeBoardId, tuneCompatibility),
          )
        : [],
    [activeBoardId, loadedForBoard, storeProfiles, tuneCompatibility],
  )
  const activeProfile =
    loadedForBoard &&
    storeActiveProfile != null &&
    isCompatibleProfile(storeActiveProfile, activeBoardId, tuneCompatibility)
      ? storeActiveProfile
      : null

  const reload = useCallback(
    (boardId: string) => {
      // intentional-suppression: profile load error is held by the tune profile store
      void loadProfiles(boardId, tuneCompatibility).catch(() => undefined)
    },
    [loadProfiles, tuneCompatibility],
  )

  useEffect(() => {
    if (enabled && activeBoardId) reload(activeBoardId)
  }, [activeBoardId, enabled, reload])

  useReloadEmptyProfilesOnConfig(
    enabled ? activeBoardId : null,
    storedBoardConfig?.capturedAtMs ?? null,
    profiles.length > 0,
    reload,
  )

  return { profiles, activeProfile, loadedForBoard, loading, selectProfile }
}
