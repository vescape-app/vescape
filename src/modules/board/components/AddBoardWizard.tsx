import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { Stack } from 'expo-router'
import { ArrowRightIcon } from 'phosphor-react-native'

import { Button } from '@/components/base/Button'
import { ScrollTopFade } from '@/components/base/ScrollTopFade'
import { Text } from '@/components/base/Text'
import { WizardProgress } from '@/components/base/WizardProgress'
import { theme, type ThemeColor } from '@/constants/theme'
import {
  ALERT_SUBSTEP_TITLES,
  AlertsStep,
} from '@/modules/board/components/add-board-wizard/AlertsStep'
import { BatteryStep } from '@/modules/board/components/add-board-wizard/BatteryStep'
import { ConfirmStep } from '@/modules/board/components/add-board-wizard/ConfirmStep'
import { NameStep } from '@/modules/board/components/add-board-wizard/NameStep'
import { ScanStep } from '@/modules/board/components/add-board-wizard/ScanStep'
import type { UseAddBoardWizard, WizardStepId } from '@/modules/board/hooks/useAddBoardWizard'

const STEP_META: Record<WizardStepId, { title: string; color: ThemeColor }> = {
  scan: { title: 'Link your board', color: theme.palette.sky.color },
  name: { title: 'Personalize your board', color: theme.palette.orange.color },
  battery: { title: 'Battery config', color: theme.palette.green.color },
  presets: { title: 'Alerts', color: theme.palette.amber.color },
  confirm: { title: 'Review & save', color: theme.palette.purple.color },
}

export function AddBoardWizard({ wizard }: { wizard: UseAddBoardWizard }) {
  const [alertSubstepIndex, setAlertSubstepIndex] = useState(0)
  const { stepId, step, steps } = wizard
  const onAlerts = stepId === 'presets'
  const { color } = STEP_META[stepId]
  const title = onAlerts ? ALERT_SUBSTEP_TITLES[alertSubstepIndex]! : STEP_META[stepId].title

  return (
    <>
      <Stack.Screen
        options={{
          headerTitle: () => (
            <WizardTitle title={title} caption={`Step ${step + 1} of ${steps.length}`} />
          ),
          headerRight: onAlerts ? () => <SkipAlerts onPress={wizard.next} /> : undefined,
        }}
      />
      <View style={styles.progress}>
        <WizardProgress
          total={steps.length}
          step={step}
          color={color}
          substep={
            onAlerts ? { index: alertSubstepIndex, total: ALERT_SUBSTEP_TITLES.length } : undefined
          }
        />
      </View>
      <View style={styles.steps}>
        <ScrollTopFade />
        {stepId === 'scan' && <ScanStep wizard={wizard} />}
        {stepId === 'name' && <NameStep wizard={wizard} />}
        {stepId === 'battery' && <BatteryStep wizard={wizard} />}
        {onAlerts && (
          <AlertsStep
            wizard={wizard}
            substepIndex={alertSubstepIndex}
            onSubstepIndexChange={setAlertSubstepIndex}
          />
        )}
        {stepId === 'confirm' && <ConfirmStep wizard={wizard} />}
      </View>
    </>
  )
}

function WizardTitle({ title, caption }: { title: string; caption: string }) {
  return (
    <View style={styles.heading}>
      <Text style={styles.title} numberOfLines={1}>
        {title}
      </Text>
      <Text style={styles.caption}>{caption}</Text>
    </View>
  )
}

function SkipAlerts({ onPress }: { onPress: () => void }) {
  return (
    <Button
      label="Skip"
      variant="secondary"
      size="sm"
      icon={ArrowRightIcon}
      iconPosition="right"
      onPress={onPress}
      testID="add-board-skip-alerts"
    />
  )
}

const styles = StyleSheet.create({
  heading: {
    alignItems: 'center',
  },
  title: {
    color: theme.neutral.textPrimary,
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 21,
  },
  caption: {
    color: theme.neutral.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
  },
  progress: {
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  steps: {
    flex: 1,
  },
})
