import { StyleSheet, View } from 'react-native'
import type { Icon } from 'phosphor-react-native'
import { G, Path, RadialGradient, Stop } from 'react-native-svg'
import Animated, {
  useAnimatedProps,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated'

import { Text } from '@/components/base/Text'
import type { PublicRideReadoutState } from '@/modules/ride-together/components/PublicRideReadout'
import { PUBLIC_RIDE_ARC, type publicRideSector } from '@/modules/ride-together/lib/publicRideArc'

const AnimatedG = Animated.createAnimatedComponent(G)
const AnimatedText = Animated.createAnimatedComponent(Text)

export function PublicRideSector({
  sector,
  index,
  readout,
  surface,
  border,
  accent,
  gradientId,
  initialActive,
}: {
  initialActive: boolean
  sector: ReturnType<typeof publicRideSector>
  index: number
  readout: SharedValue<PublicRideReadoutState>
  surface: string
  border: string
  accent: string
  gradientId: string
}) {
  const opacity = useSharedValue(initialActive ? 1 : 0)
  useAnimatedReaction(
    () => readout.get().sector === index,
    (active, previous) => {
      if (active !== previous) opacity.set(withTiming(active ? 1 : 0, { duration: 80 }))
    },
  )
  const props = useAnimatedProps(() => ({ opacity: opacity.get() }))
  return (
    <>
      <Path d={sector.path} fill={surface} stroke={border} strokeWidth={1} />
      {index !== 1 ? (
        <AnimatedG animatedProps={props}>
          <Path d={sector.path} fill={`url(#${gradientId})`} />
          <Path d={sector.outerPath} fill="none" stroke={accent} strokeWidth={3} />
        </AnimatedG>
      ) : null}
    </>
  )
}

export function PublicRideSectorGradient({ id, color }: { id: string; color: string }) {
  const { cx, cy, innerRadius, outerRadius } = PUBLIC_RIDE_ARC
  return (
    <RadialGradient
      id={id}
      cx={cx}
      cy={cy}
      rx={outerRadius}
      ry={outerRadius}
      gradientUnits="userSpaceOnUse"
    >
      <Stop offset={innerRadius / outerRadius} stopColor={color} stopOpacity={0} />
      <Stop offset={0.83} stopColor={color} stopOpacity={0.08} />
      <Stop offset={0.96} stopColor={color} stopOpacity={0.16} />
      <Stop offset={1} stopColor={color} stopOpacity={0.32} />
    </RadialGradient>
  )
}

export function PublicRideSectorGlyph({
  icon: IconComponent,
  index,
  readout,
  accent,
  muted,
  size = 20,
}: {
  icon: Icon
  index: number
  readout: SharedValue<PublicRideReadoutState>
  accent: string
  muted: string
  size?: number
}) {
  const style = useAnimatedStyle(() => ({
    opacity: readout.get().sector === index ? 1 : 0,
  }))
  return (
    <View style={{ width: size, height: size }} pointerEvents="none">
      <IconComponent size={size} color={muted} />
      <Animated.View style={[StyleSheet.absoluteFill, style]}>
        <IconComponent size={size} color={accent} />
      </Animated.View>
    </View>
  )
}

export function PublicRideSectorLabel({
  title,
  index,
  readout,
  accent,
  muted,
}: {
  title: string
  index: number
  readout: SharedValue<PublicRideReadoutState>
  accent: string
  muted: string
}) {
  const style = useAnimatedStyle(() => ({
    color: readout.get().sector === index ? accent : muted,
  }))
  return <AnimatedText style={[styles.label, style]}>{title}</AnimatedText>
}

const styles = StyleSheet.create({
  label: { fontSize: 12, fontWeight: '600', textAlign: 'center' },
})
