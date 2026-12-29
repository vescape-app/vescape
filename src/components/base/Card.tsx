import { Children, Fragment, isValidElement, type ReactNode } from 'react'
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'

import { theme, type Space } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'

export interface CardProps {
  children: ReactNode
  raised?: boolean
  divided?: boolean
  padding?: Space
  style?: StyleProp<ViewStyle>
  testID?: string
}

function cardItems(children: ReactNode): ReactNode[] {
  return Children.toArray(children).flatMap((child) =>
    isValidElement<{ children?: ReactNode }>(child) && child.type === Fragment
      ? cardItems(child.props.children)
      : [child],
  )
}

export function Card({
  children,
  raised = false,
  divided = false,
  padding,
  style,
  testID,
}: CardProps) {
  const styles = useStyles()
  return (
    <View
      testID={testID}
      style={[
        styles.card,
        raised && styles.raised,
        padding && { padding: theme.space[padding] },
        style,
      ]}
    >
      {divided
        ? cardItems(children).map((child, index) => (
            <View key={index}>
              {index > 0 ? <View style={styles.separator} /> : null}
              {child}
            </View>
          ))
        : children}
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
  card: {
    borderRadius: theme.radius.md,
    borderWidth: 1,
    overflow: 'hidden',
    backgroundColor: t.neutral.surfaceDeep,
    borderColor: t.neutral.border,
  },
  raised: {
    backgroundColor: t.neutral.surface,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: t.neutral.border,
  },
}))
