import { ArrowClockwiseIcon, CheckIcon, NavigationArrowIcon, XIcon } from 'phosphor-react-native'
import type { MapPoint, MapPointPatch, NavigationProfile, NavigationStatus } from 'vescape-core'

import { theme, type ThemeColor } from '@/constants/theme'
import { ActiveNavigationSheet } from '@/modules/map-points/components/ActiveNavigationSheet'
import { MapTargetSheet } from '@/modules/map-points/components/MapTargetSheet'
import { NavigationProfileSelector } from '@/modules/map/components/NavigationProfileSelector'
import type { MapSelection } from '@/modules/map/lib/mapSelection'

interface MapTargetSheetHostProps {
  selectedTarget: MapSelection | null
  activeTarget: MapSelection | null
  activeTargetSuppressed: boolean
  bottom: number
  editingMapPointId: string | null
  actionColor: ThemeColor
  onBeginEdit: (id: string) => void
  onEndEdit: () => void
  onNavigateSelected: () => void
  onCancelNavigation: () => void
  onConfirmNavigation: () => void
  activeNavigationAccepted: boolean
  onEditActiveNavigation: () => void
  navigationRemainingDistanceMeters: number | null
  navigationRemainingDurationSeconds: number | null
  navigationStatus: NavigationStatus | null
  navigationPath: { distanceMeters: number; durationSeconds: number } | null
  navigationComputing: boolean
  navigationProfile: NavigationProfile | null
  onRecomputeNavigation: () => void
  onSelectNavigationProfile: (profile: NavigationProfile) => void
  onDismissSelected: () => void
  onSignInForDetails?: () => void
  onAddFeature: () => void
  onSavePlace: (target: MapSelection) => void
  onEditPlace: (placeId: string) => void
  onSaveMapPoint: (id: string, patch: MapPointPatch) => Promise<MapPoint | null>
  onVoteMapPoint: (id: string, reaction: 'up' | 'down' | null) => void
  onRemoveMapPoint: (id: string) => void
  onFocusTarget: (target: MapSelection) => void
  requireAccount: () => boolean
}

export function MapTargetSheetHost({
  selectedTarget,
  activeTarget,
  activeTargetSuppressed,
  bottom,
  editingMapPointId,
  actionColor,
  onBeginEdit,
  onEndEdit,
  onNavigateSelected,
  onCancelNavigation,
  onConfirmNavigation,
  activeNavigationAccepted,
  onEditActiveNavigation,
  navigationRemainingDistanceMeters,
  navigationRemainingDurationSeconds,
  navigationStatus,
  navigationPath,
  navigationComputing,
  navigationProfile,
  onRecomputeNavigation,
  onSelectNavigationProfile,
  onDismissSelected,
  onSignInForDetails,
  onAddFeature,
  onSavePlace,
  onEditPlace,
  onSaveMapPoint,
  onVoteMapPoint,
  onRemoveMapPoint,
  onFocusTarget,
  requireAccount,
}: MapTargetSheetHostProps) {
  if (selectedTarget) {
    const isMapPoint = selectedTarget.type === 'mapPoint'
    const editing = isMapPoint && editingMapPointId === selectedTarget.id
    const ownedByMe = isMapPoint && selectedTarget.point.ownedByMe

    return (
      <MapTargetSheet
        key={selectedTarget.id}
        onSignInForDetails={onSignInForDetails}
        target={selectedTarget}
        bottom={bottom}
        mode={editing ? 'edit' : 'select'}
        action={{
          label: 'Navigate',
          accessibilityLabel: 'Navigate to target',
          icon: NavigationArrowIcon,
          accent: actionColor,
          onPress: onNavigateSelected,
        }}
        onAddFeature={onAddFeature}
        onSavePlace={() => onSavePlace(selectedTarget)}
        onEditPlace={
          selectedTarget.type === 'savedPlace'
            ? () => onEditPlace(selectedTarget.placeId)
            : undefined
        }
        onEdit={
          ownedByMe
            ? () => {
                if (!requireAccount()) return
                onBeginEdit(selectedTarget.id)
              }
            : undefined
        }
        onSaveMapPoint={onSaveMapPoint}
        onVoteMapPoint={(id, nextReaction) => {
          if (!requireAccount()) return false
          onVoteMapPoint(id, nextReaction)
          return true
        }}
        onFocusTarget={() => onFocusTarget(selectedTarget)}
        onDelete={
          ownedByMe
            ? () => {
                if (!requireAccount()) return
                onEndEdit()
                onRemoveMapPoint(selectedTarget.id)
              }
            : undefined
        }
        onDismiss={onDismissSelected}
      />
    )
  }

  if (!activeTarget || activeTargetSuppressed) return null

  if (activeNavigationAccepted) {
    return (
      <ActiveNavigationSheet
        target={activeTarget}
        bottom={bottom}
        remainingDistanceMeters={navigationRemainingDistanceMeters}
        durationSeconds={navigationRemainingDurationSeconds ?? 0}
        targetColor={actionColor}
        onOpen={onEditActiveNavigation}
        onCancel={onCancelNavigation}
      />
    )
  }

  const failureNotice = navigationStatus ? NAVIGATION_FAILURE_NOTICES[navigationStatus] : null
  return (
    <MapTargetSheet
      key={activeTarget.id}
      target={activeTarget}
      bottom={bottom}
      mode="navigation"
      action={{
        label: 'Ride it',
        accessibilityLabel: 'Accept path and return to ride view',
        icon: CheckIcon,
        accent: actionColor,
        onPress: onConfirmNavigation,
      }}
      sideActions={[
        {
          accessibilityLabel: failureNotice ? 'Retry path to target' : 'Recompute path from here',
          icon: ArrowClockwiseIcon,
          onPress: onRecomputeNavigation,
        },
        {
          accessibilityLabel: 'Cancel navigation',
          icon: XIcon,
          accent: theme.palette.red.light,
          onPress: onCancelNavigation,
        },
      ]}
      notice={failureNotice}
      path={navigationPath}
      computing={navigationComputing}
      profileSelector={
        navigationProfile ? (
          <NavigationProfileSelector
            activeProfile={navigationProfile}
            open
            onSelect={onSelectNavigationProfile}
          />
        ) : null
      }
      onFocusTarget={() => onFocusTarget(activeTarget)}
    />
  )
}

const NAVIGATION_FAILURE_NOTICES: Record<NavigationStatus, string | null> = {
  ready: null,
  fetchFailed: 'No path yet. Could not reach routing. Check your signal and retry.',
  noPathFound: 'No path leads here. Ride by the pin, bearing and distance.',
}
