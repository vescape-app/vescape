import type { StoreApi } from 'zustand'
import {
  deleteProfile as nativeDeleteProfile,
  ensureDefaultTuneProfile as nativeEnsureDefaultTuneProfile,
  getTuneProfile as nativeGetTuneProfile,
  getTuneProfiles as nativeGetTuneProfiles,
  copyProfileToBoard as nativeCopyProfileToBoard,
  type BoardConfigValues,
  type TuneProfile,
} from 'vescape-core'

import { errorMessage } from '@/helpers/error'
import { useBoardConfigValuesStore } from '@/modules/board/store/boardConfigValuesStore'
import {
  DEFAULT_TUNE_PROFILE_COLOR,
  DEFAULT_TUNE_PROFILE_ICON,
} from '@/modules/tune/lib/profileMetadata'
import { tuneCompatibilityVersion } from '@/modules/tune/lib/tuneCompatibility'
import {
  boardDiff,
  createNativeProfileWithMetadata,
  fieldsFromBoardConfig,
  isCompatibleProfile,
  renameNativeProfileWithMetadata,
  schemaFieldMap,
  withDefaultMetadata,
} from '@/modules/tune/store/tuneProfileHelpers'
import {
  INITIAL_TUNE_PROFILE_STATE,
  type TuneProfileActions,
  type TuneProfileState,
  type TuneProfileStore,
} from '@/modules/tune/store/tuneProfileStoreTypes'

let profileLoadRequestId = 0

function matchingBoardConfig(
  boardConfig: BoardConfigValues | null,
  boardId: string,
  refloatBaseVersion: string | null,
): BoardConfigValues | null {
  if (!boardConfig) return null
  if (boardConfig.boardId != null && boardConfig.boardId !== boardId) return null
  const requestedCompat = tuneCompatibilityVersion(refloatBaseVersion)
  const configCompat = tuneCompatibilityVersion(boardConfig.refloatBaseVersion)
  if (requestedCompat != null && configCompat != null && requestedCompat !== configCompat) {
    return null
  }
  return boardConfig
}

async function resolveBoardConfigForCreate(
  boardId: string,
  refloatBaseVersion: string,
): Promise<BoardConfigValues | null> {
  const store = useBoardConfigValuesStore.getState()
  const immediate =
    matchingBoardConfig(store.values, boardId, refloatBaseVersion) ??
    matchingBoardConfig(store.lastKnown, boardId, refloatBaseVersion)
  if (immediate) return immediate
  await store.loadLastKnown(boardId)
  return matchingBoardConfig(
    useBoardConfigValuesStore.getState().lastKnown,
    boardId,
    refloatBaseVersion,
  )
}

type TuneProfileLibrarySlice = TuneProfileState &
  Pick<
    TuneProfileActions,
    | 'loadProfiles'
    | 'loadProfile'
    | 'setActiveProfile'
    | 'createProfile'
    | 'renameProfile'
    | 'deleteProfile'
    | 'copyProfileToBoard'
    | 'clear'
  >

type SliceFactory = (
  set: StoreApi<TuneProfileStore>['setState'],
  get: StoreApi<TuneProfileStore>['getState'],
) => TuneProfileLibrarySlice

function keepsDrafts(
  options: { keepDrafts?: boolean } | undefined,
  compatibilityChanged: boolean,
  previousActive: TuneProfile | null,
  nextActive: TuneProfile | null,
): boolean {
  return (
    options?.keepDrafts === true &&
    !compatibilityChanged &&
    nextActive != null &&
    nextActive.id === previousActive?.id
  )
}

export const createTuneProfileLibrarySlice: SliceFactory = (set, get) => ({
  ...INITIAL_TUNE_PROFILE_STATE,

  async loadProfiles(boardId, refloatBaseVersion, options) {
    const requestId = ++profileLoadRequestId
    const state = get()
    const currentActive = state.activeProfile
    const compatibilityChanged =
      state.activeBoardId !== boardId || state.refloatBaseVersion !== refloatBaseVersion
    set({
      loading: true,
      error: null,
      activeBoardId: boardId,
      refloatBaseVersion,
      ...(compatibilityChanged
        ? {
            profiles: [],
            activeProfile: null,
            draftFields: {},
            hasDirtyFields: false,
            pendingBoardChangeset: null,
            boardDiff: [],
            hasBoardDiff: false,
          }
        : {}),
    })
    if (tuneCompatibilityVersion(refloatBaseVersion) == null) {
      set({
        profiles: [],
        activeProfile: null,
        draftFields: {},
        hasDirtyFields: false,
        pendingBoardChangeset: null,
        boardDiff: [],
        hasBoardDiff: false,
        loading: false,
        error: null,
      })
      return []
    }
    try {
      const loadedProfiles = (await nativeGetTuneProfiles(boardId, refloatBaseVersion)).map(
        withDefaultMetadata,
      )
      if (
        requestId !== profileLoadRequestId ||
        get().activeBoardId !== boardId ||
        get().refloatBaseVersion !== refloatBaseVersion
      ) {
        return get().profiles
      }
      let profiles = loadedProfiles.filter((profile) =>
        isCompatibleProfile(profile, boardId, refloatBaseVersion),
      )
      if (profiles.length === 0 && refloatBaseVersion != null) {
        const seeded = await nativeEnsureDefaultTuneProfile(boardId, refloatBaseVersion)
        if (
          requestId !== profileLoadRequestId ||
          get().activeBoardId !== boardId ||
          get().refloatBaseVersion !== refloatBaseVersion
        ) {
          return get().profiles
        }
        if (seeded) {
          profiles = [withDefaultMetadata(seeded)]
        }
      }
      const activeProfile =
        currentActive && isCompatibleProfile(currentActive, boardId, refloatBaseVersion)
          ? (profiles.find((profile) => profile.id === currentActive.id) ?? profiles[0] ?? null)
          : (profiles[0] ?? null)
      const storeValues = useBoardConfigValuesStore.getState()
      const diff = boardDiff(
        activeProfile,
        get().boardFields,
        schemaFieldMap(storeValues.values?.schema ?? storeValues.lastKnown?.schema),
      )
      const keepDrafts = keepsDrafts(options, compatibilityChanged, currentActive, activeProfile)
      set((prevState) => ({
        profiles,
        activeProfile,
        ...(keepDrafts ? {} : { draftFields: {}, hasDirtyFields: false }),
        pendingBoardChangeset:
          !compatibilityChanged &&
          activeProfile != null &&
          prevState.pendingBoardChangeset?.profileId === activeProfile.id
            ? prevState.pendingBoardChangeset
            : null,
        boardDiff: diff,
        hasBoardDiff: diff.length > 0,
        loading: false,
        error: null,
      }))
      return profiles
    } catch (error) {
      if (
        requestId !== profileLoadRequestId ||
        get().activeBoardId !== boardId ||
        get().refloatBaseVersion !== refloatBaseVersion
      ) {
        return get().profiles
      }
      set({ loading: false, error: errorMessage(error, 'Unable to load tune profiles.') })
      throw error
    }
  },

  async loadProfile(profileId) {
    set({ loading: true, error: null })
    try {
      const profile = await nativeGetTuneProfile(profileId)
      const current = get()
      const compatible =
        profile == null ||
        current.activeBoardId == null ||
        current.refloatBaseVersion == null ||
        isCompatibleProfile(profile, current.activeBoardId, current.refloatBaseVersion)
      if (!compatible) {
        set({ loading: false, error: null })
        return null
      }
      const normalizedProfile = profile ? withDefaultMetadata(profile) : null
      set((state) => {
        const diff = boardDiff(
          normalizedProfile,
          state.boardFields,
          schemaFieldMap(useBoardConfigValuesStore.getState().values?.schema),
        )
        return {
          profiles:
            normalizedProfile == null
              ? state.profiles
              : state.profiles.some((item) => item.id === normalizedProfile.id)
                ? state.profiles.map((item) =>
                    item.id === normalizedProfile.id ? normalizedProfile : item,
                  )
                : [...state.profiles, normalizedProfile],
          activeProfile: normalizedProfile,
          activeBoardId: normalizedProfile?.boardId ?? state.activeBoardId,
          draftFields: {},
          hasDirtyFields: false,
          pendingBoardChangeset:
            normalizedProfile != null &&
            state.pendingBoardChangeset?.profileId === normalizedProfile.id
              ? state.pendingBoardChangeset
              : null,
          boardDiff: diff,
          hasBoardDiff: diff.length > 0,
          loading: false,
          error: null,
        }
      })
      return normalizedProfile
    } catch (error) {
      set({ loading: false, error: errorMessage(error, 'Unable to load tune profiles.') })
      throw error
    }
  },

  setActiveProfile(profileId) {
    set((state) => {
      const profile =
        state.profiles.find(
          (p) =>
            p.id === profileId &&
            isCompatibleProfile(p, state.activeBoardId, state.refloatBaseVersion),
        ) ?? null
      if (!profile) return state
      const diff = boardDiff(
        profile,
        state.boardFields,
        schemaFieldMap(useBoardConfigValuesStore.getState().values?.schema),
      )
      return {
        activeProfile: profile,
        draftFields: {},
        hasDirtyFields: false,
        pendingBoardChangeset:
          state.pendingBoardChangeset?.profileId === profile.id
            ? state.pendingBoardChangeset
            : null,
        boardDiff: diff,
        hasBoardDiff: diff.length > 0,
      }
    })
  },

  async createProfile(name, icon, color, cloneFromProfileId) {
    const state = get()
    if (!state.activeBoardId || !state.refloatBaseVersion) return null
    let sourceFields = cloneFromProfileId
      ? (state.profiles.find(
          (p) =>
            p.id === cloneFromProfileId &&
            isCompatibleProfile(p, state.activeBoardId, state.refloatBaseVersion),
        )?.fields ?? {})
      : state.boardFields
    if (!cloneFromProfileId && Object.keys(sourceFields).length === 0) {
      const cachedConfig = await resolveBoardConfigForCreate(
        state.activeBoardId,
        state.refloatBaseVersion,
      )
      sourceFields = fieldsFromBoardConfig(cachedConfig)
    }
    set({ error: null })
    try {
      const profile = await createNativeProfileWithMetadata(
        state.activeBoardId,
        name,
        icon || DEFAULT_TUNE_PROFILE_ICON,
        color || DEFAULT_TUNE_PROFILE_COLOR,
        sourceFields,
        state.refloatBaseVersion,
      )
      set((prevState) => {
        const diff = boardDiff(
          profile,
          prevState.boardFields,
          schemaFieldMap(useBoardConfigValuesStore.getState().values?.schema),
        )
        return {
          profiles: [...prevState.profiles, profile],
          activeProfile: profile,
          draftFields: {},
          hasDirtyFields: false,
          pendingBoardChangeset: null,
          boardDiff: diff,
          hasBoardDiff: diff.length > 0,
          error: null,
        }
      })
      return profile
    } catch (error) {
      set({ error: errorMessage(error, 'Unable to create tune profile.') })
      throw error
    }
  },

  async renameProfile(profileId, name, icon, color) {
    set({ error: null })
    try {
      const updated = await renameNativeProfileWithMetadata(
        profileId,
        name,
        icon || DEFAULT_TUNE_PROFILE_ICON,
        color || DEFAULT_TUNE_PROFILE_COLOR,
      )
      set((state) => ({
        profiles: state.profiles.map((p) => (p.id === updated.id ? updated : p)),
        activeProfile: state.activeProfile?.id === updated.id ? updated : state.activeProfile,
        error: null,
      }))
      return updated
    } catch (error) {
      set({ error: errorMessage(error, 'Unable to rename tune profile.') })
      throw error
    }
  },

  async deleteProfile(profileId) {
    set({ error: null })
    try {
      await nativeDeleteProfile(profileId)
      set((state) => {
        const remaining = state.profiles.filter((p) => p.id !== profileId)
        const needSwitch = state.activeProfile?.id === profileId
        const nextActive = needSwitch ? (remaining[0] ?? null) : state.activeProfile
        const diff = boardDiff(
          nextActive,
          state.boardFields,
          schemaFieldMap(useBoardConfigValuesStore.getState().values?.schema),
        )
        return {
          profiles: remaining,
          activeProfile: nextActive,
          draftFields: needSwitch ? {} : state.draftFields,
          hasDirtyFields: needSwitch ? false : state.hasDirtyFields,
          pendingBoardChangeset:
            needSwitch || state.pendingBoardChangeset?.profileId === profileId
              ? null
              : state.pendingBoardChangeset,
          boardDiff: diff,
          hasBoardDiff: diff.length > 0,
          error: null,
        }
      })
    } catch (error) {
      set({ error: errorMessage(error, 'Unable to delete tune profile.') })
      throw error
    }
  },

  async copyProfileToBoard(profileId, targetBoardId, newName) {
    set({ error: null })
    try {
      const copied = await nativeCopyProfileToBoard(profileId, targetBoardId, newName)
      set({ error: null })
      return copied
    } catch (error) {
      set({ error: errorMessage(error, 'Unable to copy tune profile.') })
      throw error
    }
  },

  clear() {
    profileLoadRequestId += 1
    set({
      profiles: [],
      activeProfile: null,
      activeBoardId: null,
      refloatBaseVersion: null,
      draftFields: {},
      hasDirtyFields: false,
      pendingBoardChangeset: null,
      boardFields: {},
      boardDiff: [],
      hasBoardDiff: false,
      loading: false,
      saving: false,
      syncing: false,
      error: null,
    })
  },
})
