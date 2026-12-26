import { BlurTargetView, BlurView } from 'expo-blur'
import { createContext, useContext, useRef, type ReactNode, type RefObject } from 'react'
import {
  Platform,
  StyleSheet,
  View,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native'
import Animated, { type AnimatedProps } from 'react-native-reanimated'

import { SurfaceProvider } from '@/components/controls/surface'
import { ANDROID_BLUR_METHOD, BLUR_SUPPORTED } from '@/components/overlays/blurSupport'
import { theme } from '@/constants/theme'
import { useResolvedNeutralColors, useThemeStore } from '@/hooks/useTheme'

const GlassBlurContext = createContext<RefObject<View | null> | null>(null)

export function GlassBlurScope({ children }: { children: ReactNode }) {
  const target = useRef<View | null>(null)
  return <GlassBlurContext value={target}>{children}</GlassBlurContext>
}

export function GlassBlurTarget({
  style,
  children,
}: {
  style?: StyleProp<ViewStyle>
  children: ReactNode
}) {
  const target = useContext(GlassBlurContext)
  if (!target) return <View style={style}>{children}</View>
  return (
    <BlurTargetView ref={target} style={style}>
      {children}
    </BlurTargetView>
  )
}

function useGlassBlur() {
  const target = useContext(GlassBlurContext)
  const canBlur = BLUR_SUPPORTED && (Platform.OS === 'ios' || target != null)
  return { target, canBlur }
}

export type GlassSurfaceProps = Omit<AnimatedProps<ViewProps>, 'children'> & {
  children?: ReactNode
}

export function GlassSurface({ style, children, ...rest }: GlassSurfaceProps) {
  const neutral = useResolvedNeutralColors()
  const tint = useThemeStore((state) => state.resolvedTheme)
  const { target, canBlur } = useGlassBlur()
  return (
    <Animated.View
      {...rest}
      style={[
        styles.surface,
        {
          backgroundColor: canBlur ? undefined : theme.alpha(neutral.surfaceDeep, 0.85),
          borderColor: theme.alpha(neutral.textSecondary, 0.3),
        },
        style,
      ]}
    >
      {canBlur ? (
        <>
          <BlurView
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
            blurTarget={target ?? undefined}
            blurMethod={ANDROID_BLUR_METHOD}
            intensity={20}
            tint={tint}
          />
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: theme.alpha(neutral.surfaceDeep, 0.6) },
            ]}
          />
        </>
      ) : null}
      <SurfaceProvider surface="neutral">{children}</SurfaceProvider>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  surface: {
    overflow: 'hidden',
    borderRadius: 22,
    borderCurve: 'continuous',
    borderWidth: 1,
  },
})
