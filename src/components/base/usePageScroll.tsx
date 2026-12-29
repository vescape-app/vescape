import { createContext, useContext, useLayoutEffect } from 'react'
import {
  StyleSheet,
  View,
  type ScrollViewProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import { useNavigation } from 'expo-router'
import { useHeaderHeight } from 'expo-router/build/react-navigation/elements'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { theme } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'

function PageHeaderBackground() {
  const neutral = useResolvedNeutralColors()
  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          experimental_backgroundImage: `linear-gradient(to bottom, ${neutral.bg} 0%, ${theme.alpha(neutral.bg, 0.85)} 55%, ${theme.alpha(neutral.bg, 0)} 100%)`,
        },
      ]}
    />
  )
}

export const PageFooterClearance = createContext<number | undefined>(undefined)

export function usePageScroll(contentContainerStyle: StyleProp<ViewStyle>) {
  const navigation = useNavigation()
  const headerHeight = useHeaderHeight()
  const { bottom: bottomInset } = useSafeAreaInsets()
  const footerClearance = useContext(PageFooterClearance)
  const content = StyleSheet.flatten(contentContainerStyle) ?? {}

  useLayoutEffect(() => {
    navigation.setOptions({
      headerTransparent: true,
      headerBackground: () => <PageHeaderBackground />,
    })
  }, [navigation])

  return {
    headerHeight,
    bottomInset,
    scrollProps: {
      contentInsetAdjustmentBehavior: 'never' as const,
      scrollIndicatorInsets: { top: headerHeight, bottom: bottomInset },
      contentContainerStyle: [
        contentContainerStyle,
        {
          paddingTop:
            headerHeight +
            Number(content.paddingTop ?? content.paddingVertical ?? content.padding ?? 0),
          paddingBottom:
            bottomInset +
            Number(
              footerClearance ??
                content.paddingBottom ??
                content.paddingVertical ??
                content.padding ??
                0,
            ) +
            16,
        },
      ],
    } satisfies ScrollViewProps,
  }
}
