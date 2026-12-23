import { useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import type { BatteryConfig } from 'vescape-core'

import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { OpenButton, ToggleRow, ValueRow } from '@/components/dev/ShowcaseControls'
import { ModelStep } from '@/modules/board/components/add-board-wizard/ModelStep'
import { BatteryPickerSheet } from '@/modules/board/components/BatteryPickerSheet'
import { RailBrandPills, RailGrid } from '@/modules/board/components/RailPicker'
import { getBoardPreset, type RailBrand } from '@/modules/board/lib/boardPresets'
import { getBatterySummary } from '@/modules/board/lib/boardSetup'
import type { RailId } from '@/modules/board/lib/railPresets'

const MODEL = getBoardPreset('adv2')

export function ModelStepShowcase() {
  const [modelId, setModelId] = useState<string | null>('adv2')
  return (
    <ShowcaseCard name="ModelStep">
      <View style={styles.modelStep}>
        <ModelStep
          selectedId={modelId}
          onSelect={setModelId}
          onCustomBuild={() => setModelId(null)}
        />
      </View>
    </ShowcaseCard>
  )
}

export function BatteryPickerSheetShowcase() {
  const triggerRef = useRef<View>(null)
  const [open, setOpen] = useState(false)
  const [withModel, setWithModel] = useState(true)
  const [saveFails, setSaveFails] = useState(false)
  const [battery, setBattery] = useState<BatteryConfig | null>(MODEL?.batteryConfig ?? null)
  const summary = getBatterySummary(battery)

  return (
    <ShowcaseCard
      name="BatteryPickerSheet"
      controls={
        <>
          <ToggleRow label="model battery" value={withModel} onToggle={setWithModel} />
          <ToggleRow label="save fails" value={saveFails} onToggle={setSaveFails} />
        </>
      }
    >
      <ValueRow label={summary.title} value={summary.value} />
      <View ref={triggerRef} collapsable={false}>
        <OpenButton label="Open battery picker" onPress={() => setOpen(true)} />
      </View>
      <OpenButton label="Clear battery" onPress={() => setBattery(null)} />
      {open ? (
        <BatteryPickerSheet
          triggerRef={triggerRef}
          current={battery}
          suggested={withModel ? MODEL?.batteryConfig : null}
          onSubmit={(config) => {
            if (saveFails) throw new Error('Showcase save failure')
            setBattery(config)
          }}
          onClose={() => setOpen(false)}
          testIDPrefix="showcase-battery"
        />
      ) : null}
    </ShowcaseCard>
  )
}

export function RailPickerShowcase() {
  const [railId, setRailId] = useState<RailId>('adv')
  const [brand, setBrand] = useState<RailBrand | null>(null)
  return (
    <ShowcaseCard name="RailPicker">
      <RailBrandPills brand={brand} onChange={setBrand} />
      <RailGrid brand={brand} railId={railId} onSelect={setRailId} />
    </ShowcaseCard>
  )
}

const styles = StyleSheet.create({
  modelStep: { height: 460 },
})
