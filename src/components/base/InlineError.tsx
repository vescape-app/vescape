import { StyleSheet, type TextProps } from 'react-native'

import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'

interface InlineErrorProps extends Omit<TextProps, 'children'> {
  message: string | null | undefined
  align?: 'left' | 'center'
}

export function InlineError({ message, align = 'left', style, ...rest }: InlineErrorProps) {
  if (!message) return null
  return (
    <Text
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[styles.message, align === 'center' && styles.centered, style]}
      {...rest}
    >
      {message}
    </Text>
  )
}

const styles = StyleSheet.create({
  message: { color: theme.status.error.text, fontSize: 13, lineHeight: 18 },
  centered: { textAlign: 'center' },
})
