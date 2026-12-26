import { presentQuantity } from '@/helpers/units'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import {
  ChatTextIcon,
  PlusIcon,
  RadioactiveIcon,
  SpeakerHighIcon,
  SpeakerSlashIcon,
  TrashIcon,
  WaveformIcon,
} from 'phosphor-react-native'

import { Button } from '@/components/base/Button'
import { IconButton } from '@/components/base/IconButton'
import { IconTile } from '@/components/base/IconTile'
import { InlineError } from '@/components/base/InlineError'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { ConfirmModal } from '@/components/modals/ConfirmModal'
import { useOverlay } from '@/components/overlays/useOverlay'
import { theme } from '@/constants/theme'
import type { DerivedBatteryConfig } from '@/modules/battery/lib/types'
import { AlertFormSheet } from '@/modules/alerts/components/AlertFormSheet'
import type { DraftAlertRule } from '@/modules/alerts/lib/customAlertRules'
import {
  ALERT_SEVERITY_LABELS,
  parseTtsAlertSound,
  parseVoiceAlertSound,
  slotAlertSoundLabel,
} from '@/modules/alerts/lib/alertSoundString'
import { formatThresholdNumber } from '@/modules/alerts/lib/alertPresets'
import { telemetryByControlId } from '@/modules/board/constants/telemetry'
import type { MetricAlertsController } from '@/modules/alerts/hooks/useMetricAlerts'
import type { AlertRuleDraft } from '@/modules/alerts/store/alertsStore'

interface AlertRuleListProps extends Pick<
  MetricAlertsController,
  'metric' | 'controlId' | 'rules' | 'error' | 'batteryConfig'
> {
  unit: string
  onAdd: MetricAlertsController['addRule']
  onUpdate: MetricAlertsController['updateRule']
  onToggle: MetricAlertsController['toggleRule']
  onRemove: MetricAlertsController['removeRule']
}

export function AlertRuleList({
  metric,
  controlId,
  rules,
  error,
  unit,
  batteryConfig,
  onAdd,
  onUpdate,
  onToggle,
  onRemove,
}: AlertRuleListProps) {
  const form = useOverlay<DraftAlertRule | null>()
  const [deleteTarget, setDeleteTarget] = useState<DraftAlertRule | null>(null)

  const handleSave = async (draft: AlertRuleDraft) => {
    if (form.value) await onUpdate(form.value.id, draft)
    else await onAdd(draft)
  }

  return (
    <>
      {rules.map((rule) => (
        <AlertRuleRow
          key={rule.id}
          rule={rule}
          unit={unit}
          batteryConfig={batteryConfig}
          onEdit={() => form.open(rule)}
          onToggle={() => {
            // intentional-suppression: Alerts store error is rendered by the active form or list
            void onToggle(rule.id).catch(() => undefined)
          }}
          onDelete={() => setDeleteTarget(rule)}
        />
      ))}

      {rules.length === 0 && !metric ? (
        <Text variant="hint" tone="muted">
          No alerts yet. Get notified when this crosses a threshold
        </Text>
      ) : null}

      <InlineError message={error} />

      <View style={styles.addButtonRow}>
        <Button
          label="Add custom alert"
          testID="alert-add-custom"
          icon={PlusIcon}
          variant="secondary"
          size="sm"
          onPress={() => form.open(null)}
        />
      </View>

      <AlertFormSheet
        {...form.props}
        controlId={controlId}
        unit={unit}
        editRule={form.value}
        batteryConfig={batteryConfig}
        error={error}
        onSave={handleSave}
      />

      <ConfirmModal
        visible={deleteTarget != null}
        title="Delete Alert"
        message="Remove this alert? This cannot be undone."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (deleteTarget) await onRemove(deleteTarget.id)
          setDeleteTarget(null)
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </>
  )
}

function AlertRuleRow({
  rule,
  unit,
  batteryConfig,
  onEdit,
  onToggle,
  onDelete,
}: {
  rule: DraftAlertRule
  unit: string
  batteryConfig: DerivedBatteryConfig | null
  onEdit: () => void
  onToggle: () => void
  onDelete: () => void
}) {
  const preferences = useUserPreferences()
  const metric = telemetryByControlId[rule.controlId]
  const format = (value: number) =>
    metric?.quantity
      ? `${formatThresholdNumber(value, metric.quantity, preferences)} ${presentQuantity(metric, preferences).unit}`
      : formatAlertValue(value, batteryConfig, unit)
  const isGeiger = rule.thresholdMax != null
  const tts = parseTtsAlertSound(rule.spec)
  const voice = parseVoiceAlertSound(rule.spec)
  const spokenText = tts?.text ?? (voice ? 'Voice line' : null)
  const TypeIcon = isGeiger ? RadioactiveIcon : spokenText != null ? ChatTextIcon : WaveformIcon
  const detail = [
    rule.repeatEverySeconds == null ? null : `every ${rule.repeatEverySeconds}s`,
    voice ? ALERT_SEVERITY_LABELS[voice.severity] : null,
    isGeiger || spokenText != null ? null : slotAlertSoundLabel(rule.spec),
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <Touchable style={styles.ruleRow} onPress={onEdit}>
      <IconTile
        icon={TypeIcon}
        color={rule.enabled ? theme.palette.orange.color : theme.neutral.textDim}
      />
      <View style={styles.ruleContent}>
        <Text variant="body" tone={rule.enabled ? 'primary' : 'dim'}>
          {isGeiger
            ? `${format(rule.threshold)} – ${format(rule.thresholdMax!)}`
            : format(rule.threshold)}
        </Text>
        {spokenText != null && (
          <Text variant="hint" tone={rule.enabled ? 'muted' : 'dim'} numberOfLines={1}>
            {spokenText}
          </Text>
        )}
        {detail ? (
          <Text variant="caption" tone="dim">
            {detail}
          </Text>
        ) : null}
      </View>
      <IconButton
        icon={rule.enabled ? SpeakerHighIcon : SpeakerSlashIcon}
        variant="ghost"
        iconColor={rule.enabled ? theme.palette.orange.color : theme.neutral.textDim}
        accessibilityLabel={rule.enabled ? 'Mute alert' : 'Unmute alert'}
        onPress={onToggle}
      />
      <IconButton
        icon={TrashIcon}
        variant="ghost"
        iconColor={theme.status.error.color}
        accessibilityLabel="Delete alert"
        onPress={onDelete}
      />
    </Touchable>
  )
}

function formatAlertValue(value: number, bc: DerivedBatteryConfig | null, unit: string) {
  if (bc) return `${Math.round(value)}%`
  return `${value}${unit ? ` ${unit}` : ''}`
}

const styles = StyleSheet.create({
  ruleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
  },
  ruleContent: {
    flex: 1,
    gap: 1,
  },
  addButtonRow: {
    alignItems: 'center',
    marginTop: 2,
  },
})
