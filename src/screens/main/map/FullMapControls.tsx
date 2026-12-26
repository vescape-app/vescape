import { ArrowLeftIcon } from 'phosphor-react-native'
import { StyleSheet } from 'react-native'

import { IconButton } from '@/components/base/IconButton'
import { MapPointFilterMenu } from '@/modules/map-points/components/MapPointFilterMenu'
import { useMapPointStore } from '@/modules/map-points/store/mapPointStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import { exitMapMode, type MapRef } from '@/screens/main/mainMode'
import { useMainScreenStore } from '@/screens/main/mainScreenStore'
import type { AccountGateReason } from '@/screens/main/map/accountGate'
import { MapAddMenu } from '@/screens/main/map/MapAddMenu'
import { closeMapPanel, openMapPanel } from '@/screens/main/map/mapPanel'
import { MapSearch } from '@/screens/main/map/MapSearch'

interface FullMapControlsProps {
  mapRef: MapRef
  top: number
  bottom: number
  sheetBottom: number
  targetSheetVisible: boolean
  addMenuOpen: boolean
  onRequireAccount: (reason: AccountGateReason) => boolean
}

export function FullMapControls({
  mapRef,
  top,
  bottom,
  sheetBottom,
  targetSheetVisible,
  addMenuOpen,
  onRequireAccount,
}: FullMapControlsProps) {
  const filterOpen = useMainScreenStore((s) => s.mapPanel?.kind === 'filter')
  const showPlacesOnMap = useSettingsStore((s) => s.showPlacesOnMap)
  const setSetting = useSettingsStore((s) => s.set)
  const hiddenCategories = useMapPointStore((s) => s.hiddenMapPointCategories)
  const toggleCategory = useMapPointStore((s) => s.toggleMapPointCategoryVisibility)

  return (
    <>
      <IconButton
        icon={ArrowLeftIcon}
        size="sm"
        testID="map-exit"
        onPress={() => {
          closeMapPanel(mapRef)
          exitMapMode(mapRef)
        }}
        style={[styles.backButton, { top }]}
      />
      <MapSearch top={top} mapRef={mapRef} />
      {targetSheetVisible || addMenuOpen ? null : (
        <MapPointFilterMenu
          bottom={bottom}
          open={filterOpen}
          hiddenCategories={hiddenCategories}
          onToggleMenu={() => (filterOpen ? closeMapPanel(mapRef) : openMapPanel('filter', mapRef))}
          onToggleCategory={toggleCategory}
          placesVisible={showPlacesOnMap}
          onTogglePlaces={() => void setSetting('showPlacesOnMap', !showPlacesOnMap)}
        />
      )}
      {targetSheetVisible ? null : (
        <MapAddMenu
          mapRef={mapRef}
          bottom={bottom}
          sheetBottom={sheetBottom}
          onRequireAccount={onRequireAccount}
        />
      )}
    </>
  )
}

const styles = StyleSheet.create({
  backButton: {
    position: 'absolute',
    left: 12,
    zIndex: 32,
  },
})
