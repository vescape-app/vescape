import { StyleSheet, useWindowDimensions } from 'react-native'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated'

import { DualGaugeIndicator } from '@/modules/board/components/DualGaugeIndicator'
import { COMPACT_GAUGE_VERTICAL_PADDING } from '@/modules/board/components/DualGauge'
import { gaugeArcBottomForWidth } from '@/modules/board/components/DualGaugePair'
import { HUD_ARC_EDGE_INSET } from '@/modules/board/constants/telemetry'
import { GpsStatusPill } from '@/modules/location/components/GpsStatusPill'
import { useGpsStatusBadge } from '@/modules/location/hooks/useGpsStatusBadge'
import { showDevControls } from '@/config/env'
import { routes } from '@/navigation/routes'

interface LiveHudProps {
  revealProgress?: SharedValue<number>
}

function useLiveHudTop(): number {
  const insets = useSafeAreaInsets()
  return Math.max(insets.top + 46, 64)
}

export function useLiveGaugeBottom(): number {
  const top = useLiveHudTop()
  const { width } = useWindowDimensions()
  return (
    top + COMPACT_GAUGE_VERTICAL_PADDING + gaugeArcBottomForWidth(width - 2 * HUD_ARC_EDGE_INSET)
  )
}

export function LiveHud({ revealProgress }: LiveHudProps) {
  const top = useLiveHudTop()
  const gpsBadge = useGpsStatusBadge(showDevControls)
  const revealStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: revealProgress ? -52 * revealProgress.value : 0 }],
  }))

  return (
    <Animated.View style={[styles.wrap, { paddingTop: top }]} pointerEvents="box-none">
      <Animated.View style={revealStyle}>
        <DualGaugeIndicator
          compact
          transparent
          footer={
            gpsBadge ? (
              <GpsStatusPill
                badge={gpsBadge}
                onPress={() => router.push(routes.settingsNavigationDiagnostic)}
              />
            ) : null
          }
        />
      </Animated.View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
  },
})
