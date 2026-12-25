import { useState } from 'react'
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { QuestionIcon, type Icon } from 'phosphor-react-native'

import { Button } from '@/components/base/Button'
import { Markdown } from '@/components/base/Markdown'
import { EdgeDrawer } from '@/components/overlays/EdgeDrawer'
import { useTriggerRef } from '@/components/overlays/measureTrigger'
import { theme, type ThemeColor } from '@/constants/theme'

interface ContextualHelpProps {
  title: string
  content: string
  label?: string
  accessibilityLabel?: string
  dismissLabel?: string
  icon?: Icon
  iconColor?: ThemeColor
  edge?: 'auto' | 'top' | 'bottom'
  onLinkPress?: (href: string) => void
  style?: StyleProp<ViewStyle>
  testID?: string
  drawerTestID?: string
}

export function ContextualHelp({
  title,
  content,
  label = 'How this works',
  accessibilityLabel,
  dismissLabel = 'Got it',
  icon = QuestionIcon,
  iconColor = theme.palette.sky.color,
  edge = 'bottom',
  onLinkPress,
  style,
  testID,
  drawerTestID,
}: ContextualHelpProps) {
  const triggerRef = useTriggerRef()
  const [visible, setVisible] = useState(false)

  return (
    <>
      <View ref={triggerRef} collapsable={false} style={[styles.trigger, style]}>
        <Button
          label={label}
          size="sm"
          variant="secondary"
          icon={QuestionIcon}
          accessibilityLabel={accessibilityLabel ?? `${label}: ${title}`}
          testID={testID}
          onPress={() => setVisible(true)}
        />
      </View>
      <EdgeDrawer
        visible={visible}
        triggerRef={triggerRef}
        edge={edge}
        title={title}
        icon={icon}
        iconColor={iconColor}
        testID={drawerTestID}
        backdropTestID={drawerTestID ? `${drawerTestID}-backdrop` : undefined}
        onClose={() => setVisible(false)}
      >
        <View style={styles.article}>
          <Markdown onLinkPress={onLinkPress}>{content}</Markdown>
          <View style={styles.footer}>
            <Button
              label={dismissLabel}
              variant="secondary"
              accessibilityLabel={`Close ${title}`}
              testID={drawerTestID ? `${drawerTestID}-close` : undefined}
              onPress={() => setVisible(false)}
            />
          </View>
        </View>
      </EdgeDrawer>
    </>
  )
}

const styles = StyleSheet.create({
  trigger: {
    alignSelf: 'flex-start',
  },
  article: {
    gap: 20,
    paddingHorizontal: 8,
    paddingTop: 4,
    paddingBottom: 12,
  },
  footer: {
    alignItems: 'center',
    paddingTop: 4,
  },
})
