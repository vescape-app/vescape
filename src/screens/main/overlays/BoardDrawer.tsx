import { useMemo, useRef, useState, type RefObject } from 'react'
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
import { useTiltReadout } from '@/modules/board/hooks/useTiltReadout'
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
import { useBleStore } from '@/modules/board/store/bleStore'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { useLegalModeToggle } from '@/modules/legal/hooks/useLegalModeToggle'
import { useLegalPolicyStore } from '@/modules/legal/store/legalPolicyStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import { useBoardTuneProfiles } from '@/modules/tune/hooks/useBoardTuneProfiles'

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

function TiltCell({ focusAnchor }: { focusAnchor: RefObject<View | null> }) {
  const surface = useResolvedSecondaryWidgetSurface()
  const readout = useTiltReadout()

  return (
    <View style={[surface, styles.motionCell, readout && styles.tiltCellActive]}>
      <RemoteTiltControl focusAnchor={focusAnchor} readout={readout} />
    </View>
  )
}

export function BoardDrawer({
  pinEditMode = false,
  onNavigate,
  onOpenLegalLimits,
}: TuneDrawerProps) {
  const formatReferenceSpeed = useLegalReferenceSpeedFormat()
  const [legalWarningOpen, setLegalWarningOpen] = useState(false)
  const motionRowRef = useRef<View>(null)
  const pinnedBoardControls = useSettingsStore((state) => state.pinnedBoardControls)
  const pinnedSet = useMemo(() => new Set(pinnedBoardControls), [pinnedBoardControls])
  const activeBoardId = useBoardStore((state) => state.activeBoardId)
  const { profiles, activeProfile, loadedForBoard, loading, selectProfile } = useBoardTuneProfiles()
  const legalModeEnabled = useBoardStore(
    (state) =>
      state.boards.find((board) => board.id === state.activeBoardId)?.legalMode?.enabled ?? false,
  )
  const legalPolicyReference = useSettingsStore((state) => state.legalPolicy)
  const { setLegalMode, errorModal } = useLegalModeToggle(activeBoardId)
  const legalPolicies = useLegalPolicyStore((state) => state.policies)
  const legalPolicy = useMemo(
    () => legalPolicyFromReference(legalPolicies, legalPolicyReference),
    [legalPolicies, legalPolicyReference],
  )
  const showLegalWarning =
    legalPolicy?.status === 'restricted' || legalPolicy?.status === 'notRoadLegal'
  const boardConnected = useBleStore((state) => state.status === 'connected')
  const linkIntegrity = useBleStore((state) => state.linkIntegrity)
  const quickControlsEnabled = boardConnected && canRunFirmwareCommand(linkIntegrity)
  const waitingForTrustedLink = boardConnected && !quickControlsEnabled
  const openTune = () => {
    onNavigate()
    router.push(routes.tune)
  }

  const surface = useResolvedSecondaryWidgetSurface()
  const activeName = resolveActiveProfileLabel(
    activeBoardId,
    loadedForBoard,
    activeProfile?.name,
    loading,
  )
  const legalModeDescription = legalPolicy
    ? `${legalPolicy.name} · max ${formatReferenceSpeed(legalPolicy.referenceSpeedKmh)}`
    : 'Jurisdiction unresolved'

  return (
    <View style={styles.content}>
      <Text style={styles.pinHint}>
        {pinEditMode
          ? 'Tap a control to pin or unpin it.'
          : 'Tap and hold a control to pin it to the dashboard.'}
      </Text>
      <PinnableBoardSection
        control="tune"
        label="Tune"
        pinned={pinnedSet.has('tune')}
        editing={pinEditMode}
        onTogglePin={togglePin}
      >
        <TuneProfileSelectCard
          title
          activeProfile={activeProfile}
          emptyLabel={activeName}
          onEdit={openTune}
        >
          {profiles.length > 0 ? (
            <PillSelector
              size="lg"
              activeId={activeProfile?.id ?? ''}
              contained
              fitContent
              variant="lightTabs"
              style={styles.profilePills}
            >
              {profiles.map((profile) => (
                <PillSelectorItem
                  key={profile.id}
                  id={profile.id}
                  label={profile.name}
                  icon={tuneProfileIconComponent(profile.icon)}
                  color={tuneProfileColorTheme(profile.color)}
                  onPress={() => selectProfile(profile.id)}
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
            style={styles.lightPinCell}
          >
            {element}
          </PinnableBoardSection>
        )}
      />

      <View ref={motionRowRef} collapsable={false} style={styles.splitRow}>
        <PinnableBoardSection
          control="tilt"
          label="Tilt"
          pinned={pinnedSet.has('tilt')}
          editing={pinEditMode}
          onTogglePin={togglePin}
          style={styles.splitCell}
        >
          <TiltCell focusAnchor={motionRowRef} />
        </PinnableBoardSection>
        <PinnableBoardSection
          control="move"
          label="Move"
          pinned={pinnedSet.has('move')}
          editing={pinEditMode}
          onTogglePin={togglePin}
          style={styles.splitCell}
        >
          <View style={[surface, styles.motionCell]}>
            <BoardMoveControl focusAnchor={motionRowRef} />
          </View>
        </PinnableBoardSection>
      </View>

      {waitingForTrustedLink ? (
        <Text style={styles.quickDisabledNote}>Quick controls waiting for trusted board link.</Text>
      ) : null}

      <View style={styles.splitRow}>
        <PinnableBoardSection
          control="legal"
          label="Legal mode"
          pinned={pinnedSet.has('legal')}
          editing={pinEditMode}
          onTogglePin={togglePin}
          style={styles.splitCell}
        >
          <LegalModeWidget
            value={legalModeEnabled}
            description={legalModeDescription}
            warning={showLegalWarning}
            onValueChange={setLegalMode}
            onWarningPress={() => setLegalWarningOpen(true)}
          />
        </PinnableBoardSection>
        <LegalMapWidget disabled={pinEditMode} onPress={onOpenLegalLimits} />
      </View>

      <InfoModal
        visible={legalWarningOpen}
        title="Legal Road Status"
        message={legalPolicy?.warningText ?? 'This jurisdiction has restricted status.'}
        variant="warning"
        dismissLabel="Close"
        onDismiss={() => setLegalWarningOpen(false)}
      />
      <InfoModal {...errorModal} />
    </View>
  )
}

const styles = StyleSheet.create({
  content: {
    gap: 14,
  },
  pinHint: {
    marginTop: -4,
    textAlign: 'center',
    color: theme.neutral.textMuted,
    fontSize: 12,
    fontWeight: '500',
  },
  profilePills: {
    marginHorizontal: 0,
  },
  lightPinCell: {
    flexGrow: 1,
  },
  motionCell: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  tiltCellActive: {
    borderColor: theme.palette.sky.border,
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
  splitRow: {
    minHeight: 66,
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 14,
  },
})
