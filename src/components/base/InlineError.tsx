import { StyleSheet, type TextProps } from 'react-native'

import { Text } from '@/components/base/Text'

interface InlineErrorProps extends Omit<TextProps, 'children'> {
  message: string | null | undefined
  align?: 'left' | 'center'
}

export function InlineError({ message, align = 'left', style, ...rest }: InlineErrorProps) {
  if (!message) return null
  return (
    <Text
      variant="paragraph"
      tone="error"
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[align === 'center' && styles.centered, style]}
      {...rest}
    >
      {message}
    </Text>
  )
}

const styles = StyleSheet.create({
  centered: { textAlign: 'center' },
})
