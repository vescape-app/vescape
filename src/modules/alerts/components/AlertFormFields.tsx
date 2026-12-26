import { StyleSheet, View } from 'react-native'

import { Text } from '@/components/base/Text'
import { PillChoiceRow } from '@/components/forms/PillChoiceRow'
import { theme } from '@/constants/theme'
import {
  ALERT_SEVERITIES,
  ALERT_SEVERITY_LABELS,
  type AlertSeverity,
} from '@/modules/alerts/lib/alertSoundString'

const REPEAT_INTERVAL_CHOICES = [5, 10, 30, 60] as const

export function FieldLabel({ children }: { children: string }) {
  return (
    <Text variant="micro" tone="muted" style={styles.fieldLabel}>
      {children}
    </Text>
  )
}

export function RepeatField({
  value,
  onChange,
}: {
  value: number | null
  onChange: (next: number | null) => void
}) {
  return (
    <View style={styles.dialField}>
      <FieldLabel>REPEAT</FieldLabel>
      <PillChoiceRow
        options={[
          { value: null, label: 'Off' },
          ...REPEAT_INTERVAL_CHOICES.map((seconds) => ({ value: seconds, label: `${seconds}s` })),
        ]}
        value={value}
        onChange={onChange}
        accent={theme.palette.green.color}
      />
      <Text variant="caption" tone="muted">
        {value == null
          ? 'Announces once, then again only after it drops back down'
          : `Keeps announcing every ${value}s while past the threshold`}
      </Text>
    </View>
  )
}

export function SeverityField({
  value,
  onChange,
}: {
  value: AlertSeverity
  onChange: (next: AlertSeverity) => void
}) {
  return (
    <View style={styles.dialField}>
      <FieldLabel>SEVERITY</FieldLabel>
      <PillChoiceRow
        options={ALERT_SEVERITIES.map((severity) => ({
          value: severity,
          label: ALERT_SEVERITY_LABELS[severity],
        }))}
        value={value}
        onChange={onChange}
        accent={theme.palette.green.color}
      />
      <Text variant="caption" tone="muted">
        Plays the {value} sound, then speaks the message
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  dialField: {
    gap: 6,
  },
  fieldLabel: {
    letterSpacing: 0.5,
  },
})
