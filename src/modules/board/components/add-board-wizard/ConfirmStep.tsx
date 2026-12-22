import { useMemo } from 'react'
import { StyleSheet, View } from 'react-native'
import {
  ArrowLeftIcon,
  BatteryFullIcon,
  BellRingingIcon,
  BluetoothIcon,
  CheckCircleIcon,
  TextTIcon,
} from 'phosphor-react-native'

import { Button } from '@/components/base/Button'
import { Text } from '@/components/base/Text'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme } from '@/constants/theme'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { useAlertPresetFormat } from '@/modules/alerts/hooks/useAlertPresetFormat'
import { ALERT_PRESET_METRICS, type AlertPresetMetric } from '@/modules/alerts/lib/alertPresets'
import { draftAlertPreview } from '@/modules/alerts/lib/draftAlertPreview'
import { WizardStepLayout } from '@/modules/board/components/add-board-wizard/WizardStepLayout'
import { ALERT_METRIC_META } from '@/modules/board/components/add-board-wizard/alertMetricMeta'
import type { UseAddBoardWizard } from '@/modules/board/hooks/useAddBoardWizard'
import { getBatterySummary } from '@/modules/board/lib/boardSetup'
import { formatBmsSuffix, formatBoardTransport } from '@/modules/board/lib/boardTransport'

export function ConfirmStep({ wizard }: { wizard: UseAddBoardWizard }) {
  const batterySummary = getBatterySummary(wizard.battery)
  const { formatSummary } = useAlertPresetFormat()
  const { distanceUnit } = useUserPreferences()
  const { alertSummaries, previewErrors } = useMemo(() => {
    const errors: string[] = []
    const summaries = ALERT_PRESET_METRICS.map((metric) => {
      const { level, rules } = wizard.alertSetup[metric]
      const preview = draftAlertPreview(
        metric,
        level,
        {
          distanceUnit: distanceUnit,
          topSpeedKmh: wizard.topSpeedKmh,
          hasBatteryConfig: wizard.hasBatteryConfig,
        },
        rules,
      )
      if (preview.error) errors.push(`${ALERT_METRIC_META[metric].name}: ${preview.error}`)
      const ownCount = rules.filter((rule) => rule.enabled).length
      const own = ownCount > 0 ? `${ownCount} own alert${ownCount === 1 ? '' : 's'}` : null
      const presetSummary = formatSummary(metric, preview.presetRules)
      const summary = presetSummary && own ? `${presetSummary} + ${own}` : (presetSummary ?? own)
      return { metric, summary }
    }).filter((row): row is { metric: AlertPresetMetric; summary: string } => row.summary != null)
    return { alertSummaries: summaries, previewErrors: errors }
  }, [wizard.alertSetup, wizard.hasBatteryConfig, wizard.topSpeedKmh, formatSummary, distanceUnit])

  return (
    <WizardStepLayout
      footer={
        <View style={styles.footer}>
          {wizard.saveError ? (
            <Text style={{ color: theme.status.error.color }} testID="add-board-save-error">
              {wizard.saveError}
            </Text>
          ) : null}
          <View style={styles.actions}>
            <Button
              style={styles.action}
              label="Back"
              variant="secondary"
              icon={ArrowLeftIcon}
              onPress={wizard.back}
              disabled={wizard.saving}
              testID="add-board-confirm-back"
            />
            <Button
              style={styles.action}
              label="Save"
              variant="accent"
              icon={CheckCircleIcon}
              iconPosition="right"
              onPress={() => void wizard.save()}
              loading={wizard.saving}
              disabled={!wizard.canSave || previewErrors.length > 0}
              testID="add-board-save"
            />
          </View>
        </View>
      }
    >
      <SettingsCard>
        <SettingsRow
          icon={BluetoothIcon}
          iconColor={theme.palette.sky.color}
          label="Board Link"
          hint={
            wizard.draftLink
              ? `${wizard.bleName || wizard.bleId} · ${formatBoardTransport(wizard.draftLink.transport)}${formatBmsSuffix(wizard.draftLink.hasBms)}`
              : 'Offline (not linked)'
          }
        />
        <SettingsRow
          icon={TextTIcon}
          iconColor={theme.palette.orange.color}
          label="Name"
          hint={wizard.name.trim() || 'Unnamed board'}
        />
        {wizard.description.trim() ? (
          <SettingsRow
            icon={TextTIcon}
            iconColor={theme.palette.orange.color}
            label="Description"
            hint={wizard.description.trim()}
          />
        ) : null}
        <SettingsRow
          icon={BatteryFullIcon}
          iconColor={theme.palette.green.color}
          label={batterySummary.title}
          hint={batterySummary.value}
        />
      </SettingsCard>

      <SettingsSectionTitle>Alerts</SettingsSectionTitle>
      {previewErrors.map((error) => (
        <Text key={error} style={{ color: theme.status.error.color }}>
          {error}
        </Text>
      ))}
      <SettingsCard>
        {alertSummaries.length === 0 ? (
          <SettingsRow
            icon={BellRingingIcon}
            iconColor={theme.palette.amber.color}
            label="Alerts"
            hint={previewErrors.length ? 'Preview unavailable' : 'All off'}
          />
        ) : (
          alertSummaries.map(({ metric, summary }) => (
            <SettingsRow
              key={metric}
              icon={ALERT_METRIC_META[metric].icon}
              iconColor={theme.palette.amber.color}
              label={ALERT_METRIC_META[metric].name}
              hint={summary}
            />
          ))
        )}
      </SettingsCard>
    </WizardStepLayout>
  )
}

const styles = StyleSheet.create({
  footer: {
    gap: 10,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
  },
  action: {
    flex: 1,
  },
})
