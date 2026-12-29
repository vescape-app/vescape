import { useLayoutEffect } from 'react'
import { useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import type { Board } from '@/modules/board/store/boardStore'
import { useHistoryStore } from '@/modules/history/store/historyStore'
import { LegalLimitsMapOverlay } from '@/modules/legal/components/LegalLimitsMapOverlay'
import { WeatherMapOverlay } from '@/modules/weather/components/WeatherMapOverlay'
import { useWeatherStore } from '@/modules/weather/store/weatherStore'
import { HistoryOverlay } from '@/screens/main/history/HistoryOverlay'
import { enterWeatherMode, returnToLive, type MapRef } from '@/screens/main/mainMode'
import { MapControls } from '@/screens/main/map/MapControls'
import { MapModeOverlay } from '@/screens/main/map/MapModeOverlay'
import { MapModeTabs } from '@/screens/main/map/MapModeTabs'
import { MapVignette } from '@/screens/main/map/MapVignette'
import { useMainScreenStore } from '@/screens/main/mainScreenStore'
import { RideNoticeOverlay } from '@/screens/main/overlays/RideNoticeOverlay'
import { MapPointStatusBanner } from '@/modules/map-points/components/MapPointStatusBanner'
import { TelemetryOverlayHost } from '@/screens/main/overlays/TelemetryOverlayHost'
import { WeatherSidePill } from '@/screens/main/overlays/WeatherSidePill'
import { useTelemetryPanel } from '@/screens/main/overlays/TelemetryPanel'

const TELEMETRY_FADE_TIMING = { duration: 260 } as const

interface MainBoardOverlayProps {
  boards: Board[]
  activeBoardId: string | null
  activeBoard: Board | undefined
  bleStatus: string
  onStopScan: () => void
  onRetryConnect: () => void
  onSwitchBoard: (id: string) => void
  onSelectBoard: (id: string) => void
  onAddBoard: () => void
}

interface MainOverlaysProps {
  mapRef: MapRef
  heading: SharedValue<number>
  board: MainBoardOverlayProps
}

export function MainOverlays({ mapRef, heading, board }: MainOverlaysProps) {
  const mode = useMainScreenStore((s) => s.mode)
  const insets = useSafeAreaInsets()
  const weather = useWeatherStore((s) => s.weather)
  const panelHeight = useMainScreenStore((s) => s.historyPanelHeight)
  const rideSelected = useHistoryStore((s) => s.selectedSession != null)
  const revealProgress = useSharedValue(0)
  const dragOpacity = useSharedValue(0)
  const telemetryPanel = useTelemetryPanel(mode === 'telemetry')

  useLayoutEffect(() => {
    if (mode !== 'telemetry') return
    revealProgress.value = 0
    dragOpacity.value = withTiming(0, TELEMETRY_FADE_TIMING)
  }, [dragOpacity, mode, revealProgress])

  const mapControlsBottom = Math.max(insets.bottom, 12) + 12
  const mapModeTabsTop = Math.max(insets.top, 8)
  const belowMapModeTabsTop = mapModeTabsTop + 48
  const rideNoticeTop = mode === 'telemetry' ? belowMapModeTabsTop : belowMapModeTabsTop + 48
  const mapTargetBottom = Math.max(insets.bottom, 16) + 16
  const isMapMode = mode === 'map' || mode === 'weather' || mode === 'legalLimits'

  return (
    <>
      <MapVignette
        mode={mode}
        panelHeight={mode === 'history' && rideSelected ? panelHeight : 0}
        visible
        fadeOutProgress={dragOpacity}
      />

      <TelemetryOverlayHost
        mode={mode}
        mapRef={mapRef}
        revealProgress={revealProgress}
        dragOpacity={dragOpacity}
        telemetryPanel={telemetryPanel}
        {...board}
      />

      {weather && (mode === 'telemetry' || mode === 'map') ? (
        <WeatherSidePill
          icon={weather.icon}
          temperatureC={weather.temperatureC}
          precipProbability={weather.precipitationProbability}
          onPress={() => enterWeatherMode(mapRef)}
        />
      ) : null}

      {isMapMode ? <MapModeTabs mode={mode} top={mapModeTabsTop} mapRef={mapRef} /> : null}

      {mode === 'map' ? (
        <>
          <MapPointStatusBanner top={belowMapModeTabsTop} />
          <MapModeOverlay
            mapRef={mapRef}
            top={mapModeTabsTop}
            bottom={mapControlsBottom}
            sheetBottom={mapTargetBottom}
          />
        </>
      ) : null}

      <MapControls mapRef={mapRef} heading={heading} />

      <WeatherMapOverlay
        visible={mode === 'weather'}
        top={mapModeTabsTop}
        pillTop={belowMapModeTabsTop}
        onExit={() => returnToLive(mapRef)}
      />

      <LegalLimitsMapOverlay
        visible={mode === 'legalLimits'}
        top={mapModeTabsTop}
        onExit={() => returnToLive(mapRef)}
      />

      {mode === 'telemetry' || mode === 'map' ? (
        <RideNoticeOverlay top={rideNoticeTop} mapRef={mapRef} />
      ) : null}

      <HistoryOverlay mapRef={mapRef} />
    </>
  )
}
