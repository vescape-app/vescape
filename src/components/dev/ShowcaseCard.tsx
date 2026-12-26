import { View } from 'react-native'
import { useFocusTarget } from '@/components/base/focusScroll'
import { Text } from '@/components/base/Text'
import { createThemedStyles } from '@/hooks/createThemedStyles'

interface ShowcaseCardProps {
  name: string
  children: React.ReactNode
  controls?: React.ReactNode
}

export function ShowcaseCard({ name, children, controls }: ShowcaseCardProps) {
  const styles = useStyles()
  const { targetRef, onLayout, highlighted } = useFocusTarget(name)

  return (
    <View
      ref={targetRef}
      onLayout={onLayout}
      collapsable={false}
      style={[styles.card, highlighted && styles.cardHighlighted]}
    >
      <Text variant="hint" tone="sky" weight="800" style={styles.name}>
        {name}
      </Text>
      <View style={styles.preview}>{children}</View>
      {controls ? <View style={styles.controls}>{controls}</View> : null}
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
  card: {
    backgroundColor: t.neutral.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: t.neutral.border,
    overflow: 'hidden',
  },
  cardHighlighted: {
    borderColor: t.palette.sky.color,
  },
  name: { fontFamily: 'monospace', paddingHorizontal: 14, paddingTop: 10, paddingBottom: 6 },
  preview: {
    paddingHorizontal: 14,
    paddingBottom: 10,
  },
  controls: {
    borderTopWidth: 1,
    borderTopColor: t.neutral.border,
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 6,
  },
}))
