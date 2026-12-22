import { StyleSheet, View } from 'react-native'

import type { ThemeColor } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'

interface WizardProgressProps {
  total: number
  step: number
  color: ThemeColor
  substep?: {
    index: number
    total: number
  }
}

export function WizardProgress({ total, step, color, substep }: WizardProgressProps) {
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`Step ${step + 1} of ${total}`}
      style={styles.bar}
    >
      {Array.from({ length: total }, (_, index) =>
        index === step && substep ? (
          <View key={index} style={styles.substeps}>
            {Array.from({ length: substep.total }).map((__, part) => (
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
  const neutral = useResolvedNeutralColors()
  return <View style={[styles.segment, { backgroundColor: color ?? neutral.border }]} />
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
