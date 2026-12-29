import { useEffect, useState, type ReactNode } from 'react'
import {
  Animated,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import { XIcon, type Icon } from 'phosphor-react-native'

import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { SurfaceProvider } from '@/components/controls/surface'
import { useModalClosed } from '@/components/overlays/useModalClosed'
import { theme, type ThemeColor } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'

const FADE_DURATION = 120

const DEFAULT_BODY_MAX_HEIGHT = 320

interface FadeCardModalProps {
  visible: boolean
  onRequestClose?: () => void
  onClosed?: () => void
  dismissDisabled?: boolean
  title?: string
  titleIcon?: Icon
  titleIconColor?: ThemeColor
  titleIconWeight?: 'bold' | 'fill'
  titleColor?: ThemeColor
  showClose?: boolean
  footer?: ReactNode
  scrollable?: boolean
  bodyMaxHeight?: number
  cardStyle?: StyleProp<ViewStyle>
  children: ReactNode
}

export function FadeCardModal({
  visible,
  onRequestClose,
  onClosed,
  dismissDisabled = false,
  title,
  titleIcon: TitleIcon,
  titleIconColor,
  titleIconWeight = 'bold',
  titleColor,
  showClose = true,
  footer,
  scrollable = true,
  bodyMaxHeight = DEFAULT_BODY_MAX_HEIGHT,
  cardStyle,
  children,
}: FadeCardModalProps) {
  const styles = useStyles()
  const [opacity] = useState(() => new Animated.Value(0))
  const [scale] = useState(() => new Animated.Value(0.92))
  const [mounted, setMounted] = useState(false)
  const [prevVisible, setPrevVisible] = useState(false)
  const reportClosed = useModalClosed(mounted, onClosed)

  if (visible !== prevVisible) {
    setPrevVisible(visible)
    if (visible) setMounted(true)
  }

  useEffect(() => {
    if (visible) {
      Animated.parallel([
        Animated.timing(opacity, { toValue: 1, duration: FADE_DURATION, useNativeDriver: true }),
        Animated.timing(scale, { toValue: 1, duration: FADE_DURATION, useNativeDriver: true }),
      ]).start()
    } else if (mounted) {
      Animated.parallel([
        Animated.timing(opacity, { toValue: 0, duration: FADE_DURATION, useNativeDriver: true }),
        Animated.timing(scale, { toValue: 0.92, duration: FADE_DURATION, useNativeDriver: true }),
      ]).start(({ finished }) => {
        if (finished) setMounted(false)
      })
    }
  }, [visible, mounted, opacity, scale])

  const dismiss = visible && !dismissDisabled ? onRequestClose : undefined
  const header =
    title !== undefined ? (
      <View style={styles.header}>
        <View style={styles.titleWrap}>
          {TitleIcon ? (
            <TitleIcon size={16} color={titleIconColor} weight={titleIconWeight} />
          ) : null}
          <Text
            variant="heading"
            weight="800"
            style={[styles.title, titleColor ? { color: titleColor } : null]}
            textBreakStrategy="balanced"
            lineBreakStrategyIOS="standard"
          >
            {title}
          </Text>
        </View>
        {onRequestClose && showClose ? (
          <Touchable
            style={styles.closeButton}
            onPress={dismiss}
            disabled={dismissDisabled}
            accessibilityLabel="Close"
          >
            <XIcon size={15} color={theme.neutral.textSecondary} weight="bold" />
          </Touchable>
        ) : null}
      </View>
    ) : null

  return (
    <Modal
      visible={mounted}
      onDismiss={reportClosed}
      transparent
      animationType="none"
      onRequestClose={() => dismiss?.()}
    >
      <SurfaceProvider surface="neutral">
        <Animated.View
          pointerEvents={visible ? 'auto' : 'none'}
          style={[styles.overlay, { opacity }]}
        >
          {onRequestClose ? (
            <Pressable style={styles.backdrop} onPress={dismiss} disabled={dismissDisabled} />
          ) : null}
          <Animated.View style={[styles.card, cardStyle, { transform: [{ scale }] }]}>
            {header}
            {scrollable ? (
              <ScrollView
                style={{ maxHeight: bodyMaxHeight }}
                contentContainerStyle={styles.body}
                keyboardShouldPersistTaps="handled"
              >
                {children}
              </ScrollView>
            ) : (
              children
            )}
            {footer}
          </Animated.View>
        </Animated.View>
      </SurfaceProvider>
    </Modal>
  )
}

const useStyles = createThemedStyles((t) => ({
  overlay: {
    flex: 1,
    backgroundColor: t.alpha(theme.palette.mono.black, 0.6),
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
  },
  card: {
    width: '100%',
    maxWidth: 340,
    maxHeight: '78%',
    backgroundColor: t.neutral.surfaceDeep,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: t.neutral.border,
    padding: 18,
    gap: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  titleWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    flex: 1,
  },
  closeButton: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.neutral.surface,
  },
  body: {
    paddingRight: 2,
  },
}))
