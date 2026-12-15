import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { Text } from '@/components/base/Text'
import { router } from 'expo-router'
import type { BoardQuickControl } from 'vescape-core'

import { BoardLightsControl } from '@/modules/board/components/BoardLightsControl'
import { BoardMoveControl } from '@/modules/board/components/BoardMoveControl'
import { RemoteTiltControl } from '@/modules/board/components/RemoteTiltControl'
import { InfoModal } from '@/components/modals/InfoModal'
import {
  tuneProfileColorTheme,
  tuneProfileIconComponent,
} from '@/modules/tune/components/TuneProfileMetadataModal'
import { useResolvedSecondaryWidgetSurface } from '@/components/widgets/widgetSurface'
import { canRunFirmwareCommand } from '@/modules/board/lib/boardLinkIntegrity'
import { togglePinnedBoardControl } from '@/modules/board/lib/pinnedBoardControls'
import { useLegalReferenceSpeedFormat } from '@/modules/legal/hooks/useLegalLimitsFormat'
import { legalPolicyFromReference } from '@/modules/legal/lib/legalMode'
import { routes } from '@/navigation/routes'
import { theme } from '@/constants/theme'
import { TuneProfileSelectCard } from '@/modules/tune/components/TuneProfileSelectCard'
import { PillSelector, PillSelectorItem } from '@/components/controls/PillSelector'
import { PinnableBoardSection } from '@/screens/main/overlays/PinnableBoardSection'
import { LegalMapWidget, LegalModeWidget } from '@/screens/main/overlays/TuneDrawerLegalWidgets'
import { errorMessage } from '@/helpers/error'
import { useBleStore } from '@/modules/board/store/bleStore'
import { useBoardConfigFields } from '@/modules/board/store/boardConfigValuesStore'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { useLegalModeStore } from '@/modules/legal/store/legalModeStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import { useReloadEmptyProfilesOnConfig } from '@/modules/tune/hooks/useTuneScreenData'
import { tuneCompatibilityVersion } from '@/modules/tune/lib/tuneCompatibility'
import { isCompatibleProfile } from '@/modules/tune/store/tuneProfileHelpers'
import { useTuneProfileStore } from '@/modules/tune/store/tuneProfileStore'

interface TuneDrawerProps {
  pinEditMode?: boolean
  onNavigate: () => void
  onOpenLegalLimits: () => void
}

let pendingPinWrite = Promise.resolve()

function togglePin(control: BoardQuickControl) {
  const write = pendingPinWrite.then(() => {
    const settings = useSettingsStore.getState()
    const next = togglePinnedBoardControl(settings.pinnedBoardControls, control)
    return settings.set('pinnedBoardControls', next)
  })
  // intentional-suppression: settings write error is rendered by AppStorageFailureBanner
  pendingPinWrite = write.catch(() => undefined)
}

function resolveActiveProfileLabel(
  activeBoardId: string | null,
  profilesLoadedForBoard: boolean,
  activeProfileName: string | undefined,
  profileLoading: boolean,
): string {
  if (activeBoardId == null) return 'No board'
  if (!profilesLoadedForBoard) return 'Loading...'
  return activeProfileName ?? (profileLoading ? 'Loading...' : 'No config')
}

export function BoardDrawer({
  pinEditMode = false,
  onNavigate,
  onOpenLegalLimits,
}: TuneDrawerProps) {
  const formatReferenceSpeed = useLegalReferenceSpeedFormat()
  const [legalWarningOpen, setLegalWarningOpen] = useState(false)
  const [legalModeError, setLegalModeError] = useState({ message: '', visible: false })
  const motionRowRef = useRef<View>(null)
  const pinnedBoardControls = useSettingsStore((state) => state.pinnedBoardControls)
  const pinnedSet = useMemo(() => new Set(pinnedBoardControls), [pinnedBoardControls])
  const activeBoardId = useBoardStore((state) => state.activeBoardId)
  const storedBoardConfig = useBoardConfigFields(activeBoardId ?? undefined)
  const linkRefloatBaseVersion = useBoardStore(
    (state) =>
      state.boards.find((board) => board.id === state.activeBoardId)?.link?.refloatBaseVersion ??
      null,
  )
  const tuneCompatibility = storedBoardConfig?.refloatBaseVersion ?? linkRefloatBaseVersion
  const activeProfile = useTuneProfileStore((state) => state.activeProfile)
  const profiles = useTuneProfileStore((state) => state.profiles)
  const profileLoading = useTuneProfileStore((state) => state.loading)
  const profileBoardId = useTuneProfileStore((state) => state.activeBoardId)
  const profileCompatibility = useTuneProfileStore((state) => state.refloatBaseVersion)
  const loadProfiles = useTuneProfileStore((state) => state.loadProfiles)
  const setActiveProfile = useTuneProfileStore((state) => state.setActiveProfile)
  const legalModeEnabled = useBoardStore(
    (state) =>
      state.boards.find((board) => board.id === state.activeBoardId)?.legalMode?.enabled ?? false,
  )
  const legalPolicyReference = useSettingsStore((state) => state.legalPolicy)
  const setLegalModeEnabled = useLegalModeStore((state) => state.setEnabled)
  const legalPolicy = useMemo(
    () => legalPolicyFromReference(legalPolicyReference),
    [legalPolicyReference],
  )
  const showLegalWarning =
    legalPolicy?.status === 'restricted' || legalPolicy?.status === 'notRoadLegal'
  const profilesLoadedForBoard =
    activeBoardId != null &&
    profileBoardId === activeBoardId &&
    tuneCompatibilityVersion(profileCompatibility) === tuneCompatibilityVersion(tuneCompatibility)
  const boardConnected = useBleStore((state) => state.status === 'connected')
  const linkIntegrity = useBleStore((state) => state.linkIntegrity)
  const quickControlsEnabled = boardConnected && canRunFirmwareCommand(linkIntegrity)
  const waitingForTrustedLink = boardConnected && !quickControlsEnabled
  const profilesForBoard = profilesLoadedForBoard
    ? profiles.filter((profile) => isCompatibleProfile(profile, activeBoardId, tuneCompatibility))
    : []
  const activeProfileForBoard =
    profilesLoadedForBoard &&
    activeProfile != null &&
    isCompatibleProfile(activeProfile, activeBoardId, tuneCompatibility)
      ? activeProfile
      : null
  const hasProfiles = profilesForBoard.length > 0

  const reloadBoardProfiles = useCallback(
    (boardId: string) => {
      // intentional-suppression: board config store error is rendered by the drawer
      void loadProfiles(boardId, tuneCompatibility).catch(() => undefined)
    },
    [loadProfiles, tuneCompatibility],
  )

  useEffect(() => {
    if (activeBoardId) reloadBoardProfiles(activeBoardId)
  }, [activeBoardId, reloadBoardProfiles])

  useReloadEmptyProfilesOnConfig(
    activeBoardId,
    storedBoardConfig?.capturedAtMs ?? null,
    hasProfiles,
    reloadBoardProfiles,
  )

  const openTune = () => {
    onNavigate()
    router.push(routes.tune)
  }

  const openProfile = (profileId: string) => {
    setActiveProfile(profileId)
  }

  const toggleLegalMode = (enabled: boolean) => {
    if (!activeBoardId) return
    void setLegalModeEnabled(activeBoardId, enabled).catch((error: unknown) => {
      setLegalModeError({
        message: errorMessage(error, 'Could not change Legal Mode.'),
        visible: true,
      })
    })
  }

  const surface = useResolvedSecondaryWidgetSurface()
  const activeName = resolveActiveProfileLabel(
    activeBoardId,
    profilesLoadedForBoard,
    activeProfileForBoard?.name,
    profileLoading,
  )
  const legalModeDescription = legalPolicy
    ? `${legalPolicy.name} · max ${formatReferenceSpeed(legalPolicy.referenceSpeedKmh)}`
    : 'Jurisdiction unresolved'

  return (
    <View style={styles.content}>
      <PinnableBoardSection
        control="tune"
        label="Tune"
        pinned={pinnedSet.has('tune')}
        editing={pinEditMode}
        onTogglePin={togglePin}
      >
        <TuneProfileSelectCard
          title
          activeProfile={activeProfileForBoard}
          emptyLabel={activeName}
          onEdit={openTune}
        >
          {hasProfiles ? (
            <PillSelector
              size="lg"
              activeId={activeProfileForBoard?.id ?? ''}
              contained
              fitContent
              variant="lightTabs"
              style={styles.profilePills}
            >
              {profilesForBoard.map((profile) => (
                <PillSelectorItem
                  key={profile.id}
                  id={profile.id}
                  label={profile.name}
                  icon={tuneProfileIconComponent(profile.icon)}
                  color={tuneProfileColorTheme(profile.color)}
                  onPress={() => openProfile(profile.id)}
                />
              ))}
            </PillSelector>
          ) : null}
        </TuneProfileSelectCard>
      </PinnableBoardSection>

      <BoardLightsControl
        enabled={quickControlsEnabled}
        renderSwitch={(control, label, element) => (
          <PinnableBoardSection
            control={control}
            label={label}
            pinned={pinnedSet.has(control)}
            editing={pinEditMode}
            onTogglePin={togglePin}
            style={styles.splitCell}
          >
            {element}
          </PinnableBoardSection>
        )}
      />

      <View ref={motionRowRef} collapsable={false} style={[surface, styles.splitRow]}>
        <PinnableBoardSection
          control="tilt"
          label="Tilt"
          pinned={pinnedSet.has('tilt')}
          editing={pinEditMode}
          onTogglePin={togglePin}
          style={styles.splitCell}
        >
          <View style={styles.motionCell}>
            <RemoteTiltControl focusAnchor={motionRowRef} />
          </View>
        </PinnableBoardSection>
        <View style={styles.rowDivider} />
        <PinnableBoardSection
          control="move"
          label="Move"
          pinned={pinnedSet.has('move')}
          editing={pinEditMode}
          onTogglePin={togglePin}
          style={styles.splitCell}
        >
          <View style={styles.motionCell}>
            <BoardMoveControl focusAnchor={motionRowRef} />
          </View>
        </PinnableBoardSection>
      </View>

      {waitingForTrustedLink ? (
        <Text style={styles.quickDisabledNote}>Quick controls waiting for trusted board link.</Text>
      ) : null}

      <View style={[surface, styles.legalGroup]}>
        <View style={styles.splitRow}>
          <PinnableBoardSection
            control="legal"
            label="Legal mode"
            pinned={pinnedSet.has('legal')}
            editing={pinEditMode}
            onTogglePin={togglePin}
            style={styles.legalModePinCell}
          >
            <LegalModeWidget
              value={legalModeEnabled}
              description={legalModeDescription}
              warning={showLegalWarning}
              onValueChange={toggleLegalMode}
              onWarningPress={() => setLegalWarningOpen(true)}
            />
          </PinnableBoardSection>
          <View style={styles.rowDivider} />
          <View
            pointerEvents={pinEditMode ? 'none' : 'auto'}
            style={[styles.legalMapCell, pinEditMode && styles.unpinnableDimmed]}
          >
            <LegalMapWidget onPress={onOpenLegalLimits} />
          </View>
        </View>
      </View>

      <InfoModal
        visible={legalWarningOpen}
        title="Legal Road Status"
        message={legalPolicy?.warningText ?? 'This jurisdiction has restricted status.'}
        variant="warning"
        dismissLabel="Close"
        onDismiss={() => setLegalWarningOpen(false)}
      />
      <InfoModal
        visible={legalModeError.visible}
        title="Legal Mode unavailable"
        message={legalModeError.message}
        variant="danger"
        dismissLabel="Close"
        onDismiss={() => setLegalModeError((current) => ({ ...current, visible: false }))}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  content: {
    gap: 14,
  },
  profilePills: {
    marginHorizontal: 0,
  },
  motionCell: {
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  splitCell: {
    flex: 1,
    flexBasis: 0,
    minWidth: 0,
  },
  quickDisabledNote: {
    color: theme.neutral.textDim,
    fontSize: 12,
    fontWeight: '600',
  },
  legalGroup: {
    width: '100%',
  },
  legalModePinCell: {
    flex: 3,
    flexBasis: 0,
    minWidth: 0,
  },
  splitRow: {
    minHeight: 66,
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  rowDivider: {
    width: 1,
    alignSelf: 'stretch',
    backgroundColor: theme.neutral.border,
  },
  legalMapCell: {
    width: 82,
  },
  unpinnableDimmed: {
    opacity: 0.4,
  },
})
