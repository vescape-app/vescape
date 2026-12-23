import { useRef, useState } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import { ArrowRightIcon, BatteryChargingIcon } from 'phosphor-react-native'

import { Button } from '@/components/base/Button'
import { FLOATING_ACTION_CLEARANCE, FloatingAction } from '@/components/controls/FloatingAction'
import { OnewheelIcon } from '@/components/icons/OnewheelIcon'
import { EdgeDrawer } from '@/components/overlays/EdgeDrawer'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { theme } from '@/constants/theme'
import { AnimatedBoardPreview } from '@/modules/board/components/add-board-wizard/AnimatedBoardPreview'
import { BoardColorPicker } from '@/modules/board/components/add-board-wizard/BoardColorPicker'
import { BoardNameField } from '@/modules/board/components/add-board-wizard/BoardNameField'
import { BatteryPickerSheet } from '@/modules/board/components/BatteryPickerSheet'
import { RailBrandPills, RailGrid } from '@/modules/board/components/RailPicker'
import { ResetLink } from '@/modules/board/components/ResetLink'
import { BOARD_HUE } from '@/modules/board/constants/boardHue'
import type { UseAddBoardWizard } from '@/modules/board/hooks/useAddBoardWizard'
import { getBoardPreset, type BoardPreset, type RailBrand } from '@/modules/board/lib/boardPresets'
import { getBatterySummary, sameBatteryConfig } from '@/modules/board/lib/boardSetup'
import { railPreset, type RailId } from '@/modules/board/lib/railPresets'

export function SetupStep({ wizard }: { wizard: UseAddBoardWizard }) {
  const [sheet, setSheet] = useState<'rails' | 'battery' | null>(null)
  const [railBrand, setRailBrand] = useState<RailBrand | null>(null)
  const railsRef = useRef<View>(null)
  const batteryRef = useRef<View>(null)
  const model = getBoardPreset(wizard.boardPresetId)
  const battery = getBatterySummary(wizard.battery)
  const named = Boolean(wizard.name.trim())

  const selectRails = (railId: RailId) => {
    wizard.setRailId(railId)
    setSheet(null)
  }

  return (
    <View style={styles.fill}>
      <ScrollView
        contentContainerStyle={styles.content}
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.preview}>
          <AnimatedBoardPreview
            railId={wizard.railId}
            railColorId={wizard.railColorId}
            size={230}
          />
        </View>
        <BoardNameField value={wizard.name} onChange={wizard.setName} />
        <BoardColorPicker
          railColorId={wizard.railColorId}
          onRailColorChange={wizard.setRailColorId}
        />
        <SettingsCard>
          <View ref={railsRef} collapsable={false}>
            <SettingsRow
              icon={OnewheelIcon}
              iconColor={BOARD_HUE.color}
              label={railsLabel(wizard.railId)}
              hint={railsHint(wizard.railId, model)}
              onPress={() => {
                setRailBrand(null)
                setSheet('rails')
              }}
              testID="add-board-rails-row"
            />
          </View>
          <View ref={batteryRef} collapsable={false}>
            <SettingsRow
              icon={BatteryChargingIcon}
              iconColor={wizard.battery ? theme.palette.green.color : theme.palette.amber.color}
              label={wizard.battery ? battery.title : 'Set your battery'}
              hint={
                wizard.battery
                  ? `${battery.value}${batteryOrigin(wizard, model)}`
                  : 'Needed for battery level and alerts'
              }
              onPress={() => setSheet('battery')}
              testID="add-board-battery-row"
            />
          </View>
        </SettingsCard>
      </ScrollView>

      <FloatingAction>
        <Button
          label={
            !named
              ? 'Name your board first'
              : wizard.hasBatteryConfig
                ? 'Continue'
                : 'Set the battery first'
          }
          accent={BOARD_HUE.color}
          size="lg"
          icon={wizard.canSave ? ArrowRightIcon : undefined}
          iconPosition="right"
          disabled={!wizard.canSave}
          onPress={wizard.next}
          testID="add-board-setup-next"
        />
      </FloatingAction>

      <EdgeDrawer
        visible={sheet === 'rails'}
        triggerRef={railsRef}
        onClose={() => setSheet(null)}
        contentPageKey={railBrand ?? ''}
        stickyHeader={<RailBrandPills brand={railBrand} onChange={setRailBrand} />}
        title="Rails"
        icon={OnewheelIcon}
        iconColor={BOARD_HUE.color}
      >
        {model && model.railId !== wizard.railId ? (
          <ResetLink
            label={`Back to ${railsLabel(model.railId)}`}
            onPress={() => selectRails(model.railId)}
            testID="add-board-rails-reset"
          />
        ) : null}
        <RailGrid brand={railBrand} railId={wizard.railId} onSelect={selectRails} />
      </EdgeDrawer>
      {sheet === 'battery' ? (
        <BatteryPickerSheet
          triggerRef={batteryRef}
          current={wizard.battery}
          suggested={model?.batteryConfig}
          onSubmit={wizard.setBattery}
          onClose={() => setSheet(null)}
          testIDPrefix="add-board-battery"
        />
      ) : null}
    </View>
  )
}

function railsLabel(railId: RailId): string {
  const { label } = railPreset(railId)
  return label.endsWith('Rails') ? label : `${label} rails`
}

function railsHint(railId: RailId, model: BoardPreset | null): string {
  if (!model) return 'Only changes the drawing'
  return railId === model.railId ? 'From the model' : `Changed from ${railsLabel(model.railId)}`
}

function batteryOrigin({ battery }: UseAddBoardWizard, model: BoardPreset | null): string {
  if (!model) return ''
  return sameBatteryConfig(battery, model.batteryConfig) ? ', from the model' : ', changed'
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: {
    gap: 24,
    paddingHorizontal: 16,
    paddingBottom: FLOATING_ACTION_CLEARANCE + 32,
  },
  preview: {
    alignItems: 'center',
    height: 195,
    justifyContent: 'center',
    marginBottom: -16,
    transform: [{ translateY: 16 }],
  },
})
