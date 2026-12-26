import { presentQuantity } from '@/helpers/units'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { useRef, useState } from 'react'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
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
import { Text } from '@/components/base/Text'
import { ConfirmModal } from '@/components/modals/ConfirmModal'
import { theme } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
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
  const [formVisible, setFormVisible] = useState(false)
  const [editRule, setEditRule] = useState<DraftAlertRule | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<DraftAlertRule | null>(null)
  const addButtonRef = useRef<View>(null)

  const closeForm = () => {
    setFormVisible(false)
    setEditRule(null)
  }

  const handleSave = async (draft: AlertRuleDraft) => {
    if (editRule) await onUpdate(editRule.id, draft)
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
          onEdit={() => {
            setEditRule(rule)
            setFormVisible(true)
          }}
          onToggle={() => {
            // intentional-suppression: Alerts store error is rendered by the active form or list
            void onToggle(rule.id).catch(() => undefined)
          }}
          onDelete={() => setDeleteTarget(rule)}
        />
      ))}

      {rules.length === 0 && !metric ? (
        <Text style={styles.emptyHintText}>
          No alerts yet. Get notified when this crosses a threshold
        </Text>
      ) : null}

      {error ? <Text style={styles.errorText}>{error}</Text> : null}

      <View style={styles.addButtonRow} ref={addButtonRef} collapsable={false}>
        <Button
          label="Add custom alert"
          testID="alert-add-custom"
          icon={PlusIcon}
          variant="secondary"
          size="sm"
          onPress={() => {
            setEditRule(null)
            setFormVisible(true)
          }}
        />
      </View>

      <AlertFormSheet
        visible={formVisible}
        triggerRef={addButtonRef}
        controlId={controlId}
        unit={unit}
        editRule={editRule}
        batteryConfig={batteryConfig}
        error={error}
        onClose={closeForm}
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
  const neutral = useResolvedNeutralColors()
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
    <TouchableOpacity style={styles.ruleRow} onPress={onEdit} activeOpacity={0.7}>
      <View style={[styles.ruleTypeIcon, { backgroundColor: neutral.surface }]}>
        <TypeIcon
          size={18}
          color={rule.enabled ? theme.palette.orange.color : theme.neutral.textDim}
          weight="duotone"
        />
      </View>

      <View style={styles.ruleContent}>
        <Text style={[styles.ruleThreshold, !rule.enabled && styles.ruleTextDisabled]}>
          {isGeiger
            ? `${format(rule.threshold)} – ${format(rule.thresholdMax!)}`
            : format(rule.threshold)}
        </Text>
        {spokenText != null && (
          <Text
            style={[styles.ruleTtsTemplate, !rule.enabled && styles.ruleTextDisabled]}
            numberOfLines={1}
          >
            {spokenText}
          </Text>
        )}
        {detail ? (
          <Text style={[styles.ruleDetail, !rule.enabled && styles.ruleTextDisabled]}>
            {detail}
          </Text>
        ) : null}
      </View>

      <TouchableOpacity
        onPress={(e) => {
          e.stopPropagation()
          onToggle()
        }}
        hitSlop={8}
        style={styles.ruleAction}
      >
        {rule.enabled ? (
          <SpeakerHighIcon size={16} color={theme.palette.orange.color} />
        ) : (
          <SpeakerSlashIcon size={16} color={theme.neutral.textDim} />
        )}
      </TouchableOpacity>

      <TouchableOpacity
        onPress={(e) => {
          e.stopPropagation()
          onDelete()
        }}
        hitSlop={8}
        style={styles.ruleAction}
      >
        <TrashIcon size={15} color={theme.status.error.color} />
      </TouchableOpacity>
    </TouchableOpacity>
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
  ruleTypeIcon: {
    width: 32,
    height: 32,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ruleContent: {
    flex: 1,
  },
  ruleThreshold: {
    color: theme.neutral.textPrimary,
    fontSize: 14,
    fontWeight: '500',
  },
  ruleTtsTemplate: {
    color: theme.neutral.textMuted,
    fontSize: 12,
    fontWeight: '500',
    marginTop: 1,
  },
  ruleDetail: {
    color: theme.neutral.textDim,
    fontSize: 11,
    fontWeight: '500',
    marginTop: 1,
  },
  ruleTextDisabled: {
    color: theme.neutral.textDim,
  },
  ruleAction: {
    padding: 6,
  },
  addButtonRow: {
    alignItems: 'center',
    marginTop: 2,
  },
  emptyHintText: {
    color: theme.neutral.textMuted,
    fontSize: 12,
    fontWeight: '500',
  },
  errorText: {
    color: theme.status.error.color,
    fontSize: 12,
    fontWeight: '500',
  },
})
