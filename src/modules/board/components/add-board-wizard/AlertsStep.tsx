import { useCallback, type Dispatch, type SetStateAction } from 'react'

import type { ThemeColor } from '@/constants/theme'
import { MetricAlerts } from '@/modules/alerts/components/MetricAlerts'
import { ALERT_PRESET_METRIC_UNITS } from '@/modules/alerts/constants/metricLabels'
import { useDraftMetricAlerts, type DraftAlertSetup } from '@/modules/alerts/hooks/useMetricAlerts'
import { ALERT_PRESET_METRICS, type AlertPresetMetric } from '@/modules/alerts/lib/alertPresets'
import {
  WizardNextButton,
  WizardStepLayout,
} from '@/modules/board/components/add-board-wizard/WizardStepLayout'
import { ALERT_METRIC_META } from '@/modules/board/components/add-board-wizard/alertMetricMeta'
import type { UseAddBoardWizard } from '@/modules/board/hooks/useAddBoardWizard'

export const ALERT_SUBSTEP_TITLES = ALERT_PRESET_METRICS.map(
  (metric) => `${ALERT_METRIC_META[metric].name} alert`,
)

export function AlertsStep({
  wizard,
  accent,
  substepIndex,
  onSubstepIndexChange,
}: {
  wizard: UseAddBoardWizard
  accent: ThemeColor
  substepIndex: number
  onSubstepIndexChange: Dispatch<SetStateAction<number>>
}) {
  const { next } = wizard
  const metric = ALERT_PRESET_METRICS[substepIndex]!
  const isLast = substepIndex === ALERT_PRESET_METRICS.length - 1
  const onNext = () => (isLast ? next() : onSubstepIndexChange((current) => current + 1))
  const description =
    metric === 'speed'
      ? 'Pick how loudly speed warns you, then set the fastest you consider yourself capable of riding.'
      : 'Pick how loudly this metric warns you. Adjust it any time from its control on the main screen.'

  return (
    <WizardStepLayout
      description={description}
      footer={
        <WizardNextButton
          accent={accent}
          onPress={onNext}
          label={isLast ? 'Done' : 'Next'}
          testID="add-board-presets-next"
        />
      }
    >
      <DraftMetricAlerts key={metric} wizard={wizard} metric={metric} />
    </WizardStepLayout>
  )
}

function DraftMetricAlerts({
  wizard,
  metric,
}: {
  wizard: UseAddBoardWizard
  metric: AlertPresetMetric
}) {
  const { setAlertSetup } = wizard
  const onChange = useCallback(
    (setup: DraftAlertSetup) => setAlertSetup(metric, setup),
    [setAlertSetup, metric],
  )
  const controller = useDraftMetricAlerts(metric, {
    setup: wizard.alertSetup[metric],
    topSpeedKmh: wizard.topSpeedKmh,
    setTopSpeedKmh: wizard.setTopSpeedKmh,
    hasBatteryConfig: wizard.hasBatteryConfig,
    batteryConfig: wizard.batteryConfig,
    onChange,
  })

  return <MetricAlerts controller={controller} unit={ALERT_PRESET_METRIC_UNITS[metric]} />
}
