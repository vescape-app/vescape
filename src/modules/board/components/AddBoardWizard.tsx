import { useCallback, useState } from 'react'
import { BackHandler, StyleSheet, View } from 'react-native'
import { Stack, useFocusEffect } from 'expo-router'
import { ArrowRightIcon } from 'phosphor-react-native'

import { Button } from '@/components/base/Button'
import { HeaderBackButton } from '@/components/base/HeaderBackButton'
import { ScrollTopFade } from '@/components/base/ScrollTopFade'
import { Text } from '@/components/base/Text'
import { WizardProgress } from '@/components/base/WizardProgress'
import { theme, type ThemeColor } from '@/constants/theme'
import {
  ALERT_SUBSTEP_TITLES,
  AlertsStep,
} from '@/modules/board/components/add-board-wizard/AlertsStep'
import { ConfirmStep } from '@/modules/board/components/add-board-wizard/ConfirmStep'
import { ModelStep } from '@/modules/board/components/add-board-wizard/ModelStep'
import { ScanStep } from '@/modules/board/components/add-board-wizard/ScanStep'
import { SetupStep } from '@/modules/board/components/add-board-wizard/SetupStep'
import { BOARD_HUE } from '@/modules/board/constants/boardHue'
import {
  WIZARD_STEPS,
  type UseAddBoardWizard,
  type WizardStepId,
} from '@/modules/board/hooks/useAddBoardWizard'

const STEP_META: Record<WizardStepId, { title: string; color: ThemeColor }> = {
  scan: { title: 'Link your board', color: theme.palette.sky.color },
  model: { title: 'Which board is it?', color: BOARD_HUE.color },
  setup: { title: 'Make it yours', color: BOARD_HUE.color },
  presets: { title: 'Alerts', color: theme.palette.amber.color },
  confirm: { title: 'Review & save', color: theme.palette.purple.color },
}

const STEP_COLORS = WIZARD_STEPS.map((id) => STEP_META[id].color)

export function AddBoardWizard({ wizard }: { wizard: UseAddBoardWizard }) {
  const [alertSubstepIndex, setAlertSubstepIndex] = useState(0)
  const { stepId, step, steps } = wizard
  const onAlerts = stepId === 'presets'
  const { color } = STEP_META[stepId]
  const title = onAlerts ? ALERT_SUBSTEP_TITLES[alertSubstepIndex]! : STEP_META[stepId].title

  const { back, saving } = wizard
  const canStepBack = step > 0
  const inAlertSubstep = onAlerts && alertSubstepIndex > 0

  const stepBack = useCallback(() => {
    if (saving) return
    if (inAlertSubstep) setAlertSubstepIndex((current) => current - 1)
    else back()
  }, [back, inAlertSubstep, saving])

  useFocusEffect(
    useCallback(() => {
      if (!canStepBack) return
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        stepBack()
        return true
      })
      return () => subscription.remove()
    }, [canStepBack, stepBack]),
  )

  return (
    <>
      <Stack.Screen
        options={{
          gestureEnabled: !canStepBack,
          headerLeft: () => <HeaderBackButton onPress={canStepBack ? stepBack : undefined} />,
          headerTitle: () => (
            <WizardTitle title={title} caption={`Step ${step + 1} of ${steps.length}`} />
          ),
          headerRight: onAlerts ? () => <SkipAlerts onPress={wizard.next} /> : undefined,
        }}
      />
      <View style={styles.progress}>
        <WizardProgress
          step={step}
          colors={STEP_COLORS}
          substep={
            onAlerts ? { index: alertSubstepIndex, total: ALERT_SUBSTEP_TITLES.length } : undefined
          }
        />
      </View>
      <View style={styles.steps}>
        <ScrollTopFade />
        {stepId === 'scan' && <ScanStep wizard={wizard} />}
        {stepId === 'model' && (
          <ModelStep
            selectedId={wizard.boardPresetId}
            onSelect={wizard.selectBoardPreset}
            onCustomBuild={wizard.selectCustomBuild}
          />
        )}
        {stepId === 'setup' && <SetupStep wizard={wizard} />}
        {onAlerts && (
          <AlertsStep
            wizard={wizard}
            accent={color}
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
