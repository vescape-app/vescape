import type { ComponentProps } from 'react'

import { openFavoriteRide, openRide } from '@/screens/main/history/historySession'
import { enterLegalLimitsMode, enterMapMode } from '@/screens/main/mainMode'
import { useMainScreenStore } from '@/screens/main/mainScreenStore'
import { cancelNavigation, focusOffscreenIndicator } from '@/screens/main/map/mapTargets'
import { useActiveNavigationTarget } from '@/screens/main/map/useMapTargets'
import { TelemetryOverlay } from '@/screens/main/overlays/TelemetryOverlay'

type TelemetryOverlayHostProps = Omit<
  ComponentProps<typeof TelemetryOverlay>,
  | 'offscreenMapIndicators'
  | 'activeNavigationTarget'
  | 'onEnterMapFocus'
  | 'onCancelMapFocus'
  | 'onEnterLegalLimits'
  | 'onOpenHistoryRide'
  | 'onOpenHistoryFavorite'
  | 'onOffscreenIndicatorPress'
  | 'onCancelNavigation'
>

export function TelemetryOverlayHost(props: TelemetryOverlayHostProps) {
  const { mapRef } = props
  const offscreenMapIndicators = useMainScreenStore((s) => s.offscreenMapIndicators)
  const enterMode = useMainScreenStore((s) => s.enterMode)
  const activeNavigationTarget = useActiveNavigationTarget()
  return (
    <TelemetryOverlay
      {...props}
      offscreenMapIndicators={offscreenMapIndicators}
      activeNavigationTarget={activeNavigationTarget}
      onEnterMapFocus={() => enterMapMode(mapRef)}
      onCancelMapFocus={() => enterMode('telemetry')}
      onEnterLegalLimits={() => enterLegalLimitsMode(mapRef)}
      onOpenHistoryRide={openRide}
      onOpenHistoryFavorite={openFavoriteRide}
      onOffscreenIndicatorPress={(indicator) => focusOffscreenIndicator(indicator, mapRef)}
      onCancelNavigation={cancelNavigation}
    />
  )
}
