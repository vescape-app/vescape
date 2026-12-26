import { useRouter } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { ConfirmModal } from '@/components/modals/ConfirmModal'
import { theme } from '@/constants/theme'
import { useMapStore } from '@/modules/map/store/mapStore'
import { MapTargetSheetHost } from '@/modules/map-points/components/MapTargetSheetHost'
import { useDeviceAccountReady } from '@/modules/profile/hooks/useDeviceAccountReady'
import { useSelectedBoardRailColor } from '@/modules/ride-together/lib/selectedBoardRailColor'
import { placeEditorHref, routes } from '@/navigation/routes'
import { exitMapMode, type MapRef } from '@/screens/main/mainMode'
import {
  selectAddPanel,
  selectTargetPanel,
  useMainScreenStore,
} from '@/screens/main/mainScreenStore'
import { accountGateCopy, type AccountGateReason } from '@/screens/main/map/accountGate'
import { FullMapControls } from '@/screens/main/map/FullMapControls'
import { openAddMenuAt } from '@/screens/main/map/mapPanel'
import {
  cancelNavigation,
  clearMapTarget,
  editMapPointTarget,
  navigateToTarget,
  removeMapPointTarget,
  saveMapPoint,
  voteMapPoint,
} from '@/screens/main/map/mapTargets'
import { useActiveNavigationTarget, useSelectedMapTarget } from '@/screens/main/map/useMapTargets'

interface MapModeOverlayProps {
  mapRef: MapRef
  top: number
  bottom: number
  sheetBottom: number
}

export function MapModeOverlay({ mapRef, top, bottom, sheetBottom }: MapModeOverlayProps) {
  const router = useRouter()
  const accountReady = useDeviceAccountReady()
  const riderColor = useSelectedBoardRailColor()
  const [signInReason, setSignInReason] = useState<AccountGateReason | null>(null)
  const addMenuOpen = useMainScreenStore((s) => selectAddPanel(s) != null)
  const editing = useMainScreenStore((s) => selectTargetPanel(s)?.editing ?? false)
  const selectedTarget = useSelectedMapTarget()
  const activeTarget = useActiveNavigationTarget()

  const navigationStatus = useMapStore((s) => s.navigation?.status ?? null)
  const navigationProfile = useMapStore((s) => s.navigation?.profile ?? null)
  const navigationDistanceMeters = useMapStore((s) => s.navigation?.distanceMeters ?? 0)
  const navigationDurationSeconds = useMapStore((s) => s.navigation?.durationSeconds ?? 0)
  const navigationAccepted = useMapStore(
    (s) => s.navigation != null && s.acceptedNavigationRevision === s.navigation.revision,
  )
  const navigationRemainingDistanceMeters = useMapStore(
    (s) => s.routeProgress?.remainingMeters ?? null,
  )
  const navigationRemainingDurationSeconds = useMapStore(
    (s) => s.routeProgress?.remainingDurationSeconds ?? null,
  )
  const navigationComputing = useMapStore((s) => s.navigationComputing)
  const recomputeNavigation = useMapStore((s) => s.recomputeNavigation)
  const setNavigationProfile = useMapStore((s) => s.setNavigationProfile)
  const acceptNavigation = useMapStore((s) => s.acceptNavigation)
  const editNavigation = useMapStore((s) => s.editNavigation)

  const requireAccount = (reason: AccountGateReason) => {
    if (!accountReady) setSignInReason(reason)
    return accountReady
  }

  return (
    <>
      <View pointerEvents="box-none" style={styles.mapInterface}>
        <FullMapControls
          mapRef={mapRef}
          top={top}
          bottom={bottom}
          sheetBottom={sheetBottom}
          targetSheetVisible={selectedTarget != null || (activeTarget != null && !addMenuOpen)}
          addMenuOpen={addMenuOpen}
          onRequireAccount={requireAccount}
        />
        <MapTargetSheetHost
          onSignInForDetails={accountReady ? undefined : () => void requireAccount('details')}
          selectedTarget={selectedTarget}
          activeTarget={activeTarget}
          activeTargetSuppressed={addMenuOpen}
          bottom={sheetBottom}
          editingMapPointId={editing && selectedTarget ? selectedTarget.id : null}
          actionColor={riderColor ?? theme.palette.green.light}
          onBeginEdit={() => editMapPointTarget(true)}
          onEndEdit={() => editMapPointTarget(false)}
          onNavigateSelected={() => {
            if (requireAccount('navigate') && selectedTarget) void navigateToTarget(selectedTarget)
          }}
          onCancelNavigation={() => {
            editNavigation()
            cancelNavigation()
          }}
          onConfirmNavigation={() => {
            acceptNavigation()
            exitMapMode(mapRef)
          }}
          activeNavigationAccepted={navigationAccepted}
          onEditActiveNavigation={editNavigation}
          navigationRemainingDistanceMeters={navigationRemainingDistanceMeters}
          navigationRemainingDurationSeconds={navigationRemainingDurationSeconds}
          navigationStatus={navigationStatus}
          navigationPath={
            navigationStatus === 'ready'
              ? {
                  distanceMeters: navigationDistanceMeters,
                  durationSeconds: navigationDurationSeconds,
                }
              : null
          }
          navigationComputing={navigationComputing}
          navigationProfile={navigationProfile}
          onRecomputeNavigation={() => void recomputeNavigation()}
          onSelectNavigationProfile={(profile) => void setNavigationProfile(profile)}
          onDismissSelected={clearMapTarget}
          onAddFeature={() => {
            if (selectedTarget && selectedTarget.type !== 'mapPoint') {
              openAddMenuAt(selectedTarget, mapRef)
            }
          }}
          onSavePlace={(target) => {
            clearMapTarget()
            router.push(
              placeEditorHref({
                lat: String(target.latitude),
                lng: String(target.longitude),
                name: target.type === 'place' ? target.title : undefined,
              }),
            )
          }}
          onEditPlace={(placeId) => {
            clearMapTarget()
            router.push(placeEditorHref({ placeId }))
          }}
          onSaveMapPoint={saveMapPoint}
          onVoteMapPoint={(id, reaction) => void voteMapPoint(id, reaction)}
          onRemoveMapPoint={removeMapPointTarget}
          onFocusTarget={(target) =>
            mapRef.current?.centerCoordinatePreservingCamera([target.longitude, target.latitude])
          }
          requireAccount={() => requireAccount('contribute')}
        />
      </View>

      <ConfirmModal
        visible={signInReason != null}
        title={accountGateCopy[signInReason ?? 'contribute'].title}
        message={accountGateCopy[signInReason ?? 'contribute'].message}
        confirmLabel="Sign in"
        cancelLabel="Not now"
        onConfirm={() => {
          setSignInReason(null)
          router.push(routes.signIn)
        }}
        onCancel={() => setSignInReason(null)}
      />
    </>
  )
}

const styles = StyleSheet.create({
  mapInterface: {
    ...StyleSheet.absoluteFill,
    zIndex: 44,
  },
})
