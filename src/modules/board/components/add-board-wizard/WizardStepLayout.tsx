import { useEffect, useRef, type ReactNode } from 'react'
import { Keyboard, ScrollView, StyleSheet, View } from 'react-native'
import { Text } from '@/components/base/Text'
import { ArrowLeftIcon, ArrowRightIcon } from 'phosphor-react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { SCROLL_TOP_FADE_HEIGHT } from '@/components/base/ScrollTopFade'
import { Button } from '@/components/base/Button'
import { theme } from '@/constants/theme'

interface WizardStepLayoutProps {
  description?: ReactNode
  footer?: ReactNode
  revealBottomOnKeyboard?: boolean
  alignContentTop?: boolean
  children: ReactNode
}

export function WizardStepLayout({
  description,
  footer,
  revealBottomOnKeyboard = false,
  alignContentTop = false,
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
    <View style={[styles.fill, { paddingBottom: bottom + 16 }]}>
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={styles.body}
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
      >
        {description ? <Text style={styles.description}>{description}</Text> : null}
        <View style={[styles.mainContent, alignContentTop && styles.mainContentTop]}>
          <View style={styles.contentStack}>{children}</View>
        </View>
      </ScrollView>
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </View>
  )
}

interface WizardNavActionsProps {
  canContinue: boolean
  onBack: () => void
  onNext: () => void
  nextLabel?: string
  testIDPrefix: string
}

export function WizardNavActions({
  canContinue,
  onBack,
  onNext,
  nextLabel = 'Next',
  testIDPrefix,
}: WizardNavActionsProps) {
  return (
    <View style={styles.actions}>
      <Button
        style={styles.action}
        label="Back"
        variant="secondary"
        icon={ArrowLeftIcon}
        onPress={onBack}
        testID={`${testIDPrefix}-back`}
      />
      <Button
        style={styles.action}
        label={nextLabel}
        icon={ArrowRightIcon}
        iconPosition="right"
        onPress={onNext}
        disabled={!canContinue}
        testID={`${testIDPrefix}-next`}
      />
    </View>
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
  mainContentTop: {
    justifyContent: 'flex-start',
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
  actions: {
    flexDirection: 'row',
    gap: 10,
  },
  footer: {
    paddingBottom: 4,
  },
  action: {
    flex: 1,
  },
})
