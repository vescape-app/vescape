import { useState, type RefObject } from 'react'
import { StyleSheet, View, type ScrollView } from 'react-native'
import {
  BatteryFullIcon,
  BellRingingIcon,
  BluetoothIcon,
  CheckCircleIcon,
  TextTIcon,
} from 'phosphor-react-native'

import { ScrollTopFade } from '@/components/base/ScrollTopFade'
import { WizardProgress, type WizardProgressStep } from '@/components/base/WizardProgress'
import { theme } from '@/constants/theme'

import {
  ALERT_SUBSTEP_COUNT,
  AlertsStep,
} from '@/modules/board/components/add-board-wizard/AlertsStep'
import { BatteryStep } from '@/modules/board/components/add-board-wizard/BatteryStep'
import { ConfirmStep } from '@/modules/board/components/add-board-wizard/ConfirmStep'
import { NameStep } from '@/modules/board/components/add-board-wizard/NameStep'
import { ScanStep } from '@/modules/board/components/add-board-wizard/ScanStep'
import type { UseAddBoardWizard, WizardStepId } from '@/modules/board/hooks/useAddBoardWizard'

const STEP_META: Record<WizardStepId, Omit<WizardProgressStep, 'key'>> = {
  scan: { label: 'Pair', icon: BluetoothIcon, color: theme.palette.sky.color },
  name: { label: 'Name', icon: TextTIcon, color: theme.palette.orange.color },
  battery: { label: 'Battery', icon: BatteryFullIcon, color: theme.palette.green.color },
  presets: { label: 'Alerts', icon: BellRingingIcon, color: theme.palette.amber.color },
  confirm: { label: 'Confirm', icon: CheckCircleIcon, color: theme.palette.purple.color },
}

interface Props {
  wizard: UseAddBoardWizard
  onLinkActiveStepIndexChange?: (index: number) => void
  scrollRef?: RefObject<ScrollView | null>
}

export function AddBoardWizard({ wizard, onLinkActiveStepIndexChange, scrollRef }: Props) {
  const [alertSubstepIndex, setAlertSubstepIndex] = useState(0)

  return (
    <>
      <WizardProgress
        steps={wizard.steps.map((id) => ({
          key: id,
          ...STEP_META[id],
          substep:
            id === 'presets' && wizard.stepId === 'presets'
              ? { index: alertSubstepIndex, total: ALERT_SUBSTEP_COUNT }
              : undefined,
        }))}
        step={wizard.step}
      />
      <View style={styles.steps}>
        <ScrollTopFade />
        {wizard.stepId === 'scan' && (
          <ScanStep
            wizard={wizard}
            scrollRef={scrollRef}
            onLinkActiveStepIndexChange={onLinkActiveStepIndexChange}
          />
        )}
        {wizard.stepId === 'name' && <NameStep wizard={wizard} />}
        {wizard.stepId === 'battery' && <BatteryStep wizard={wizard} />}
        {wizard.stepId === 'presets' && (
          <AlertsStep
            wizard={wizard}
            substepIndex={alertSubstepIndex}
            onSubstepIndexChange={setAlertSubstepIndex}
          />
        )}
        {wizard.stepId === 'confirm' && <ConfirmStep wizard={wizard} />}
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  steps: {
    flex: 1,
    marginTop: -10,
  },
})
