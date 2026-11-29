import { useState, type RefObject } from 'react'
import { StyleSheet, View } from 'react-native'
import type { BoardBatteryDraft } from '@/modules/board/hooks/useEditBoardForm'
import { Text } from '@/components/base/Text'
import { BatteryChargingIcon } from 'phosphor-react-native'

import { BoardBatteryForm } from '@/modules/board/components/BoardBatteryForm'
import { Button } from '@/components/base/Button'
import { EdgeDrawer } from '@/components/overlays/EdgeDrawer'
import { theme } from '@/constants/theme'

interface BoardBatteryEditorModalProps {
  triggerRef: RefObject<View | null>
  initial: BoardBatteryDraft
  unconfigured: boolean
  saving: boolean
  onSave: (draft: BoardBatteryDraft) => Promise<boolean>
  onClose: () => void
}

export function BoardBatteryEditorModal({
  triggerRef,
  initial,
  unconfigured,
  saving,
  onSave,
  onClose,
}: BoardBatteryEditorModalProps) {
  const [draft, setDraft] = useState(initial)
  const [error, setError] = useState('')
  const changed = (Object.keys(initial) as (keyof BoardBatteryDraft)[]).some(
    (key) => draft[key] !== initial[key],
  )
  function change<K extends keyof BoardBatteryDraft>(key: K, value: BoardBatteryDraft[K]) {
    setError('')
    setDraft((current) => ({ ...current, [key]: value }))
  }
  const persist = async () => {
    try {
      if (await onSave(draft)) return true
      setError('Enter a valid voltage range with the maximum above the minimum.')
    } catch {
      setError('Could not save the battery configuration. Close again to retry.')
    }
    return false
  }
  return (
    <EdgeDrawer
      visible
      triggerRef={triggerRef}
      onClose={onClose}
      beforeClose={async () => !saving && (!changed || (await persist()))}
      title="Battery"
      icon={BatteryChargingIcon}
      iconColor={theme.settingsIcon.battery}
    >
      <View style={styles.content} pointerEvents={saving ? 'none' : 'auto'}>
        <BoardBatteryForm
          {...draft}
          onChangeBatteryMode={(value) => change('batteryMode', value)}
          onChangeCellPresetId={(value) => change('cellPresetId', value)}
          onChangeSeriesCount={(value) => change('seriesCount', value)}
          onChangeParallelCount={(value) => change('parallelCount', value)}
          onChangeManualMinVoltage={(value) => change('manualMinVoltage', value)}
          onChangeManualMaxVoltage={(value) => change('manualMaxVoltage', value)}
          testIDPrefix="edit-board-battery"
        />
        {unconfigured && !changed && (
          <Button
            label="Use this battery configuration"
            loading={saving}
            onPress={async () => {
              if (await persist()) onClose()
            }}
          />
        )}
        {error ? (
          <>
            <Text>{error}</Text>
            <Button label="Discard changes" variant="secondary" onPress={onClose} />
          </>
        ) : null}
      </View>
    </EdgeDrawer>
  )
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 24, gap: 20 },
})
