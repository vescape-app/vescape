import { View } from 'react-native'
import { SpeakerHighIcon } from 'phosphor-react-native'
import { previewAlertSound } from 'vescape-core'

import { Text } from '@/components/base/Text'
import { IconButton } from '@/components/base/IconButton'
import { Touchable } from '@/components/base/Touchable'
import { Input } from '@/components/forms/Input'
import { Switch } from '@/components/controls/Switch'
import { theme } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import type { DerivedBatteryConfig } from '@/modules/battery/lib/types'
import type { getAlertDialConfig } from '@/modules/alerts/lib/alertFormDefaults'
import { getMessagePlaceholders } from '@/modules/alerts/lib/alertFormDefaults'
import { FieldLabel, SeverityField } from '@/modules/alerts/components/AlertFormFields'
import { useAlertMessageFormat } from '@/modules/alerts/hooks/useAlertMessageFormat'
import {
  type AlertSeverity,
  formatTtsAlertSound,
  formatVoiceAlertSound,
} from '@/modules/alerts/lib/alertSoundString'

export function AlertMessageField({
  severity,
  onChangeSeverity,
  voiceKey,
  tts,
  onChangeTts,
  controlId,
  unit,
  threshold,
  dialConfig,
  batteryConfig,
  messageTemplate,
  onChangeTemplate,
}: {
  severity: AlertSeverity
  onChangeSeverity: (next: AlertSeverity) => void
  voiceKey: string | null
  tts: boolean
  onChangeTts: (next: boolean) => void
  controlId: string
  unit: string
  threshold: number
  dialConfig: ReturnType<typeof getAlertDialConfig>
  batteryConfig: DerivedBatteryConfig | null
  messageTemplate: string
  onChangeTemplate: (next: string | ((current: string) => string)) => void
}) {
  const styles = useStyles()
  const formatMessage = useAlertMessageFormat()
  const speaksTts = tts || voiceKey == null
  const preview = (
    <IconButton
      icon={SpeakerHighIcon}
      size="sm"
      accessibilityLabel="Preview the spoken message"
      onPress={() =>
        previewAlertSound(
          !speaksTts && voiceKey
            ? formatVoiceAlertSound(severity, voiceKey, Math.round(threshold))
            : formatTtsAlertSound(
                severity,
                formatMessage(
                  messageTemplate,
                  threshold,
                  unit,
                  dialConfig,
                  controlId,
                  batteryConfig,
                ),
              ),
        )
      }
      style={styles.previewButton}
    />
  )
  return (
    <View style={styles.messageField}>
      <SeverityField value={severity} onChange={onChangeSeverity} />
      {voiceKey != null && (
        <View style={styles.ttsRow}>
          <View style={styles.ttsText}>
            <FieldLabel>TTS</FieldLabel>
            <Text variant="hint" tone="muted">
              {speaksTts
                ? 'Your text, spoken by the system voice.'
                : 'The voice pack line, with the threshold as its value.'}
            </Text>
          </View>
          {!speaksTts && preview}
          <Switch value={speaksTts} onValueChange={onChangeTts} />
        </View>
      )}
      {speaksTts && (
        <>
          <FieldLabel>TEMPLATE</FieldLabel>
          <Input
            value={messageTemplate}
            onChangeText={onChangeTemplate}
            multiline
            placeholder="e.g. Speed {value} {unit}"
            placeholderTextColor={theme.neutral.textDim}
            style={styles.templateInput}
          />
          <View style={styles.placeholderRow}>
            {getMessagePlaceholders(controlId, batteryConfig).map((ph) => (
              <Touchable
                key={ph}
                style={styles.placeholderChip}
                onPress={() => onChangeTemplate((t) => t + ph)}
              >
                <Text variant="hint" tone="secondary" weight="600">
                  {ph}
                </Text>
              </Touchable>
            ))}
            {preview}
          </View>
        </>
      )}
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
  messageField: {
    gap: 8,
  },
  templateInput: {
    minHeight: 72,
    textAlignVertical: 'top',
  },
  placeholderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  previewButton: {
    marginLeft: 'auto',
  },
  ttsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  ttsText: {
    flex: 1,
    gap: 2,
  },
  placeholderChip: {
    borderRadius: theme.radius.pill,
    backgroundColor: t.alpha(t.neutral.surfaceDeep, 0.85),
    borderColor: t.neutral.border,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
}))
