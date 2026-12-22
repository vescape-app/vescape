import { Children, Fragment, isValidElement, type ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { useResolvedNeutralColors } from '@/hooks/useTheme'

export interface SettingsCardProps {
  children: ReactNode
}

function cardItems(children: ReactNode): ReactNode[] {
  return Children.toArray(children).flatMap((child) =>
    isValidElement<{ children?: ReactNode }>(child) && child.type === Fragment
      ? cardItems(child.props.children)
      : [child],
  )
}

export function SettingsCard({ children }: SettingsCardProps) {
  const items = cardItems(children)
  const neutral = useResolvedNeutralColors()

  return (
    <View
      style={[styles.card, { backgroundColor: neutral.surfaceDeep, borderColor: neutral.border }]}
    >
      {items.map((child, index) => (
        <View key={index}>
          {index > 0 ? (
            <View style={[styles.separator, { backgroundColor: neutral.border }]} />
          ) : null}
          {child}
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
  },
  separator: {
    height: StyleSheet.hairlineWidth,
  },
})
