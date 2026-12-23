import { StyleSheet, View } from 'react-native'

import { theme, type ThemeColor } from '@/constants/theme'
import { useResolvedColor } from '@/hooks/useTheme'

interface WizardProgressProps {
  step: number
  colors: readonly ThemeColor[]
  substep?: {
    index: number
    total: number
  }
}

export function WizardProgress({ step, colors, substep }: WizardProgressProps) {
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`Step ${step + 1} of ${colors.length}`}
      style={styles.bar}
    >
      {colors.map((color, index) =>
        index === step && substep ? (
          <View key={index} style={styles.substeps}>
            {Array.from({ length: substep.total }, (_, part) => (
              <Segment key={part} color={part <= substep.index ? color : null} />
            ))}
          </View>
        ) : (
          <Segment key={index} color={index <= step ? color : null} />
        ),
      )}
    </View>
  )
}

function Segment({ color }: { color: ThemeColor | null }) {
  const backgroundColor = useResolvedColor(color ?? theme.neutral.border)
  return <View style={[styles.segment, { backgroundColor }]} />
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    gap: 5,
  },
  segment: {
    flex: 1,
    height: 3,
    borderRadius: 1.5,
  },
  substeps: {
    flex: 1,
    flexDirection: 'row',
    gap: 2,
  },
})
