import * as Haptics from 'expo-haptics'
import { useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import type { MapPointCategory } from 'vescape-core'

import { theme } from '@/constants/theme'
import { useResolvedAccentColors } from '@/hooks/useTheme'
import { coordinateSelection } from '@/modules/map/lib/mapSelection'
import { MapPointAddMenu } from '@/modules/map-points/components/MapPointAddMenu'
import { useMapPointStore } from '@/modules/map-points/store/mapPointStore'
import { useSelectedBoardRailColor } from '@/modules/ride-together/lib/selectedBoardRailColor'
import { placeEditorHref } from '@/navigation/routes'
import type { MapRef } from '@/screens/main/mainMode'
import { selectAddPanel, useMainScreenStore } from '@/screens/main/mainScreenStore'
import type { AccountGateReason } from '@/screens/main/map/accountGate'
import { CenterPlacementPointer } from '@/screens/main/map/CenterPlacementPointer'
import { closeMapPanel, openMapPanel } from '@/screens/main/map/mapPanel'
import { mapPointSelection, navigateToTarget, selectMapTarget } from '@/screens/main/map/mapTargets'

const PLACEMENT_PULSE_MS = 180

interface MapAddMenuProps {
  mapRef: MapRef
  bottom: number
  sheetBottom: number
  onRequireAccount: (reason: AccountGateReason) => boolean
}

export function MapAddMenu(props: MapAddMenuProps) {
  const open = useMainScreenStore((s) => selectAddPanel(s) != null)
  return <AddMenu key={open ? 'open' : 'closed'} open={open} {...props} />
}

function AddMenu({
  open,
  mapRef,
  bottom,
  sheetBottom,
  onRequireAccount,
}: MapAddMenuProps & { open: boolean }) {
  const router = useRouter()
  const accents = useResolvedAccentColors()
  const riderColor = useSelectedBoardRailColor()
  const [pulseKey, setPulseKey] = useState(0)
  const placementRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(placementRef.current), [])

  const confirmCenter = async () => {
    const center = await mapRef.current?.getViewfinderCoordinate()
    if (!center) return null
    await Haptics.selectionAsync()
    return selectAddPanel(useMainScreenStore.getState()) ? center : null
  }

  const handleSelectCategory = async (category: MapPointCategory) => {
    if (!onRequireAccount('contribute')) return
    const center = await confirmCenter()
    if (!center) return
    setPulseKey((key) => key + 1)
    clearTimeout(placementRef.current)
    placementRef.current = setTimeout(() => {
      closeMapPanel(mapRef)
      void useMapPointStore
        .getState()
        .addMapPoint(category, center.latitude, center.longitude)
        .then((point) => {
          const { mode, mapPanel } = useMainScreenStore.getState()
          if (point && mode === 'map' && !mapPanel) {
            selectMapTarget(mapPointSelection(point), mapRef, true)
          }
        })
    }, PLACEMENT_PULSE_MS)
  }

  const handleSavePlace = async () => {
    const center = await confirmCenter()
    if (!center) return
    closeMapPanel(mapRef)
    router.push(placeEditorHref({ lat: String(center.latitude), lng: String(center.longitude) }))
  }

  const handleNavigate = async () => {
    const center = await confirmCenter()
    if (!center) return
    closeMapPanel(mapRef)
    if (onRequireAccount('navigate')) {
      await navigateToTarget(coordinateSelection(center.longitude, center.latitude, 'coordinate'))
    }
  }

  return (
    <>
      {open ? (
        <CenterPlacementPointer color={riderColor ?? accents.green.color} pulseKey={pulseKey} />
      ) : null}
      <MapPointAddMenu
        bottom={bottom}
        sheetBottom={sheetBottom}
        open={open}
        navigationColor={riderColor ?? theme.palette.green.light}
        onToggle={() => (open ? closeMapPanel(mapRef) : openMapPanel('add', mapRef))}
        onSelectCategory={(category) => void handleSelectCategory(category)}
        onSavePlace={() => void handleSavePlace()}
        onSelectNavigationPoint={() => void handleNavigate()}
      />
    </>
  )
}
