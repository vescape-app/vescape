import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react'
import { Keyboard, ScrollView, StyleSheet, View } from 'react-native'
import { Text } from '@/components/base/Text'
import { ArrowRightIcon } from 'phosphor-react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { SCROLL_TOP_FADE_HEIGHT } from '@/components/base/ScrollTopFade'
import { Button } from '@/components/base/Button'
import { floatingActionBottomInset } from '@/components/controls/FloatingAction'
import { theme } from '@/constants/theme'

interface WizardStepLayoutProps {
  description?: ReactNode
  footer?: ReactNode
  revealBottomOnKeyboard?: boolean
  children: ReactNode
}

export function WizardStepLayout({
  description,
  footer,
  revealBottomOnKeyboard = false,
  children,
}: WizardStepLayoutProps) {
  const scrollRef = useRef<ScrollView>(null)
  const { bottom } = useSafeAreaInsets()

  useEffect(() => {
    if (!revealBottomOnKeyboard) return

    const subscription = Keyboard.addListener('keyboardDidShow', () => {
      requestAnimationFrame(() => {
        scrollRef.current?.scrollToEnd({ animated: true })
      })
    })
    return () => subscription.remove()
  }, [revealBottomOnKeyboard])

  return (
    <View style={[styles.fill, { paddingBottom: floatingActionBottomInset(bottom) }]}>
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={styles.body}
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
      >
        {description ? <Text style={styles.description}>{description}</Text> : null}
        <View style={styles.mainContent}>
          <View style={styles.contentStack}>{children}</View>
        </View>
      </ScrollView>
      {footer}
    </View>
  )
}

type WizardNextButtonProps = Omit<ComponentProps<typeof Button>, 'style' | 'size' | 'iconPosition'>

export function WizardNextButton({
  label,
  icon = ArrowRightIcon,
  ...button
}: WizardNextButtonProps) {
  return (
    <Button
      style={styles.next}
      size="lg"
      label={label}
      icon={icon}
      iconPosition="right"
      {...button}
    />
  )
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    paddingHorizontal: 16,
    gap: 14,
  },
  scroll: {
    flex: 1,
  },
  body: {
    flexGrow: 1,
    justifyContent: 'space-between',
    gap: 14,
    paddingTop: SCROLL_TOP_FADE_HEIGHT,
    paddingBottom: 4,
  },
  mainContent: {
    flex: 1,
    minHeight: 0,
    justifyContent: 'center',
  },
  contentStack: {
    gap: 14,
    paddingBottom: 6,
  },
  description: {
    color: theme.neutral.textSecondary,
    fontSize: 13,
    fontWeight: '500',
    lineHeight: 18,
    textAlign: 'center',
  },
  next: {
    alignSelf: 'center',
    minWidth: 168,
  },
})
