import { useEffect, useRef } from 'react'
import { View, StyleSheet } from 'react-native'
import { useSharedValue } from 'react-native-reanimated'

import { GlassBlurScope, GlassBlurTarget } from '@/components/overlays/GlassSurface'
import { useRideLink } from '@/screens/main/history/useRideLink'
import { useMainScreenStore } from '@/screens/main/mainScreenStore'
import type { MainMapHandle } from '@/screens/main/map/MainMap'
import { MainMapContainer } from '@/screens/main/map/MainMapContainer'
import { MainOverlays } from '@/screens/main/overlays/MainOverlays'
import { useMainBack } from '@/screens/main/useMainBack'

import type { Board } from '@/modules/board/store/boardStore'
import { useMapStore } from '@/modules/map/store/mapStore'
import { useMapPointStore } from '@/modules/map-points/store/mapPointStore'
import { useDeviceAccountReady } from '@/modules/profile/hooks/useDeviceAccountReady'
import { theme } from '@/constants/theme'

interface MainScreenProps {
  activeBoard: Board | undefined
  activeBoardId: string | null
  boards: Board[]
  boardsSettled: boolean
  bleStatus: string
  onStopScan: () => void
  onRetryConnect: () => void
  onSwitchBoard: (id: string) => void
  onSelectBoard: (id: string) => void
  onAddBoard: () => void
}

export function MainScreen({
  activeBoard,
  activeBoardId,
  boards,
  boardsSettled,
  bleStatus,
  onStopScan,
  onRetryConnect,
  onSwitchBoard,
  onSelectBoard,
  onAddBoard,
}: MainScreenProps) {
  const mapRef = useRef<MainMapHandle>(null)
  const selectorHeading = useSharedValue(0)
  const accountReady = useDeviceAccountReady()

  useMainBack(mapRef)
  useRideLink()

  useEffect(() => {
    void useMapStore.getState().loadDirectionPoint()
    return () => useMainScreenStore.setState({ mapPanel: null, activeNavigationTarget: null })
  }, [])

  useEffect(() => {
    void useMapPointStore.getState().reload()
  }, [accountReady])

  if (!boardsSettled) return null

  return (
    <GlassBlurScope>
      <View style={styles.container}>
        <GlassBlurTarget style={StyleSheet.absoluteFill}>
          <MainMapContainer mapRef={mapRef} selectorHeading={selectorHeading} />
        </GlassBlurTarget>
        <MainOverlays
          mapRef={mapRef}
          heading={selectorHeading}
          board={{
            boards,
            activeBoardId,
            activeBoard,
            bleStatus,
            onStopScan,
            onRetryConnect,
            onSwitchBoard,
            onSelectBoard,
            onAddBoard,
          }}
        />
      </View>
    </GlassBlurScope>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.neutral.bg,
  },
})
