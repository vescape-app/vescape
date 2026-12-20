import { useRouter } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { ConfirmModal } from '@/components/modals/ConfirmModal'
import { useSelectedBoardRailColor } from '@/modules/ride-together/lib/selectedBoardRailColor'
import type { MapSelection } from '@/modules/map/lib/mapSelection'
import { useMapStore } from '@/modules/map/store/mapStore'
import { MapTargetSheetHost } from '@/modules/map-points/components/MapTargetSheetHost'
import { useDeviceAccountReady } from '@/modules/profile/hooks/useDeviceAccountReady'
import { useResolvedAccentColors } from '@/hooks/useTheme'
import { placeEditorHref, routes } from '@/navigation/routes'
import { FullMapControls } from '@/screens/main/map/FullMapControls'
import { accountGateCopy, type AccountGateReason } from '@/screens/main/map/accountGate'
import { navigationActionColors } from '@/screens/main/map/navigationActionColors'
import type { MapModeOverlayProps } from '@/screens/main/map/mapModeOverlayTypes'

export function MapModeOverlay({
  visible,
  mapRef,
  mapInteractionHandlerRef,
  top,
  bottom,
  sheetBottom,
  searchProximity,
  directionPoint,
  activeNavigationTarget,
  selectedNavigationTarget,
  longPressMapTarget,
  onExit,
  onLongPressMapTargetHandled,
  onSelectNavigationTarget,
  onNavigateTarget,
  onNavigateSelectedTarget,
  onCancelNavigation,
  onDismissSelectedTarget,
  updateMapPoint,
  setMapPointReaction,
  onRemoveMapPoint,
}: MapModeOverlayProps) {
  const router = useRouter()
  const accountReady = useDeviceAccountReady()
  const riderColor = useSelectedBoardRailColor()
  const [signInReason, setSignInReason] = useState<AccountGateReason | null>(null)
  const [editingMapPointId, setEditingMapPointId] = useState<string | null>(null)
  const [addMenuOpen, setAddMenuOpen] = useState(false)

  const navigationStatus = useMapStore((s) => s.navigation?.status ?? null)
  const navigationProfile = useMapStore((s) => s.navigation?.profile ?? null)
  const navigationDistanceMeters = useMapStore((s) => s.navigation?.distanceMeters ?? 0)
  const navigationDurationSeconds = useMapStore((s) => s.navigation?.durationSeconds ?? 0)
  const navigationRevision = useMapStore((s) => s.navigation?.revision ?? null)
  const acceptedNavigationRevision = useMapStore((s) => s.acceptedNavigationRevision)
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

  const navigationTarget =
    activeNavigationTarget ??
    (directionPoint
      ? ({
          type: 'coordinate',
          id: `direction-${directionPoint.latitude}-${directionPoint.longitude}`,
          latitude: directionPoint.latitude,
          longitude: directionPoint.longitude,
          title: 'Direction point',
          subtitle: null,
        } satisfies MapSelection)
      : null)
  const targetSheetVisible =
    selectedNavigationTarget != null || (navigationTarget != null && !addMenuOpen)
  const activeNavigationAccepted =
    navigationRevision != null && acceptedNavigationRevision === navigationRevision
  const accents = useResolvedAccentColors()
  const navigationAction = navigationActionColors(
    riderColor,
    accents.green.light,
    accents.green.light,
  )

  const focusTargetOnMap = useCallback(
    (target: MapSelection) => {
      mapRef.current?.centerCoordinatePreservingCamera([target.longitude, target.latitude])
    },
    [mapRef],
  )

  const requireAccount = useCallback(
    (reason: AccountGateReason) => {
      if (accountReady) return true
      setSignInReason(reason)
      return false
    },
    [accountReady],
  )
  const requireMapAccount = useCallback(() => requireAccount('contribute'), [requireAccount])
  const navigateTarget = useCallback(
    async (target: MapSelection) => {
      if (requireAccount('navigate')) await onNavigateTarget(target)
    },
    [onNavigateTarget, requireAccount],
  )

  useEffect(() => {
    if (selectedNavigationTarget?.type === 'mapPoint') return
    const frame = requestAnimationFrame(() => setEditingMapPointId(null))
    return () => cancelAnimationFrame(frame)
  }, [selectedNavigationTarget])

  useEffect(() => {
    if (visible) return
    const frame = requestAnimationFrame(() => setAddMenuOpen(false))
    return () => cancelAnimationFrame(frame)
  }, [visible])

  useEffect(() => {
    if (!visible || !longPressMapTarget) return
    const frame = requestAnimationFrame(() => {
      mapRef.current?.centerCoordinatePreservingCamera([
        longPressMapTarget.longitude,
        longPressMapTarget.latitude,
      ])
      setEditingMapPointId(null)
      setAddMenuOpen(true)
      onDismissSelectedTarget()
      onLongPressMapTargetHandled()
    })
    return () => cancelAnimationFrame(frame)
  }, [longPressMapTarget, mapRef, onDismissSelectedTarget, onLongPressMapTargetHandled, visible])

  const handleOpenAddFeatureAtSelectedTarget = useCallback(() => {
    if (!selectedNavigationTarget || selectedNavigationTarget.type === 'mapPoint') return
    mapRef.current?.centerCoordinatePreservingCamera([
      selectedNavigationTarget.longitude,
      selectedNavigationTarget.latitude,
    ])
    setEditingMapPointId(null)
    setAddMenuOpen(true)
    onDismissSelectedTarget()
  }, [mapRef, onDismissSelectedTarget, selectedNavigationTarget])

  const handleSavePlaceAtTarget = useCallback(
    (target: MapSelection) => {
      onDismissSelectedTarget()
      router.push(
        placeEditorHref({
          lat: String(target.latitude),
          lng: String(target.longitude),
          name: target.type === 'place' ? target.title : undefined,
        }),
      )
    },
    [onDismissSelectedTarget, router],
  )

  const handleEditPlace = useCallback(
    (placeId: string) => {
      onDismissSelectedTarget()
      router.push(placeEditorHref({ placeId }))
    },
    [onDismissSelectedTarget, router],
  )

  return (
    <>
      <View
        pointerEvents={visible ? 'box-none' : 'none'}
        style={[styles.mapInterface, visible ? styles.visible : styles.hidden]}
      >
        {visible ? (
          <FullMapControls
            mapRef={mapRef}
            mapInteractionHandlerRef={mapInteractionHandlerRef}
            top={top}
            bottom={bottom}
            sheetBottom={sheetBottom}
            searchProximity={searchProximity}
            onExit={onExit}
            onSelectNavigationTarget={onSelectNavigationTarget}
            onNavigateTarget={navigateTarget}
            bottomControlsVisible={!targetSheetVisible}
            addMenuOpen={addMenuOpen}
            onAddMenuVisibilityChange={setAddMenuOpen}
            onBeginEditMapPoint={setEditingMapPointId}
            onRequireAccount={requireAccount}
          />
        ) : null}
        {visible ? (
          <MapTargetSheetHost
            onSignInForDetails={
              accountReady
                ? undefined
                : () => {
                    requireAccount('details')
                  }
            }
            selectedTarget={selectedNavigationTarget}
            activeTarget={navigationTarget}
            activeTargetSuppressed={addMenuOpen}
            bottom={sheetBottom}
            editingMapPointId={editingMapPointId}
            actionColor={navigationAction.color}
            actionTextColor={navigationAction.textColor}
            onBeginEdit={setEditingMapPointId}
            onEndEdit={() => setEditingMapPointId(null)}
            onNavigateSelected={() => {
              if (requireAccount('navigate')) void onNavigateSelectedTarget()
            }}
            onCancelNavigation={() => {
              editNavigation()
              onCancelNavigation()
            }}
            onConfirmNavigation={() => {
              acceptNavigation()
              onExit()
            }}
            activeNavigationAccepted={activeNavigationAccepted}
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
            onDismissSelected={() => {
              setEditingMapPointId(null)
              setAddMenuOpen(false)
              onDismissSelectedTarget()
            }}
            onAddFeature={handleOpenAddFeatureAtSelectedTarget}
            onSavePlace={handleSavePlaceAtTarget}
            onEditPlace={handleEditPlace}
            onSaveMapPoint={updateMapPoint}
            onVoteMapPoint={setMapPointReaction}
            onRemoveMapPoint={onRemoveMapPoint}
            onFocusTarget={focusTargetOnMap}
            requireAccount={requireMapAccount}
          />
        ) : null}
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
  visible: {
    opacity: 1,
  },
  hidden: {
    opacity: 0,
  },
})
