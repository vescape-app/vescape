import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { RadioIndicator } from '@/components/controls/RadioIndicator'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { theme } from '@/constants/theme'

const OPTIONS = ['Retro', 'Classic', 'Custom'] as const

export function RadioIndicatorShowcase() {
  const [selected, setSelected] = useState<string>(OPTIONS[0])

  return (
    <ShowcaseCard name="RadioIndicator">
      <Text variant="section" style={styles.group}>
        sm: list rows
      </Text>
      {OPTIONS.map((option) => (
        <Touchable
          key={option}
          style={styles.row}
          onPress={() => setSelected(option)}
          accessibilityRole="radio"
          checked={option === selected}
        >
          <RadioIndicator selected={option === selected} />
          <Text variant="body">{option}</Text>
        </Touchable>
      ))}

      <Text variant="section" style={styles.group}>
        lg: card trailing edge, accents
      </Text>
      <View style={styles.cells}>
        <RadioIndicator selected={false} size="lg" />
        <RadioIndicator selected size="lg" />
        <RadioIndicator selected size="lg" accent={theme.palette.pink.color} />
        <RadioIndicator selected size="lg" accent={theme.palette.amber.color} />
        <RadioIndicator selected size="lg" accent={theme.palette.green.color} />
      </View>
    </ShowcaseCard>
  )
}

const styles = StyleSheet.create({
  group: { marginTop: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
  },
  cells: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
})
