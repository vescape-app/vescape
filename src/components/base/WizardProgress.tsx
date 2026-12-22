import { StyleSheet, View } from 'react-native'
import type { Icon } from 'phosphor-react-native'

import { Text } from '@/components/base/Text'
import { theme, type ThemeColor } from '@/constants/theme'

export interface WizardProgressStep {
  key: string
  label: string
  icon: Icon
  color: ThemeColor
  substep?: {
    index: number
    total: number
  }
}

interface Props {
  steps: readonly WizardProgressStep[]
  step: number
}

export function WizardProgress({ steps, step }: Props) {
  return (
    <View style={styles.container}>
      <View style={styles.bar}>
        {steps.map((item, index) => {
          const substep = item.substep
          return (
            <View
              key={item.key}
              style={[
                styles.segment,
                index <= step && !substep ? { backgroundColor: item.color } : undefined,
                substep && styles.substepSegment,
              ]}
            >
              {substep
                ? Array.from({ length: substep.total }, (_, segmentIndex) => (
                    <View
                      key={segmentIndex}
                      style={[
                        styles.subsegment,
                        segmentIndex <= substep.index && { backgroundColor: item.color },
                      ]}
                    />
                  ))
                : null}
            </View>
          )
        })}
      </View>
      <View style={styles.labels}>
        {steps.map((item, index) => {
          const active = index <= step
          return (
            <View key={item.key} style={styles.labelItem}>
              <item.icon
                size={12}
                color={active ? item.color : theme.neutral.textDim}
                weight="bold"
              />
              <Text style={[styles.label, active && { color: item.color }]} numberOfLines={1}>
                {item.label}
              </Text>
            </View>
          )
        })}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    gap: 8,
    marginBottom: 12,
  },
  bar: {
    flexDirection: 'row',
    gap: 4,
  },
  segment: {
    flex: 1,
    height: 2,
    borderRadius: 1,
    backgroundColor: theme.neutral.border,
  },
  substepSegment: {
    flexDirection: 'row',
    gap: 2,
    backgroundColor: 'transparent',
  },
  subsegment: {
    flex: 1,
    height: 2,
    borderRadius: 1,
    backgroundColor: theme.neutral.border,
  },
  labels: {
    flexDirection: 'row',
    gap: 4,
  },
  labelItem: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  label: {
    flex: 1,
    minWidth: 0,
    color: theme.neutral.textDim,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
})
