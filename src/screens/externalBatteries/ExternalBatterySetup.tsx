import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import {
  linkExternalBatteryCandidate,
  saveExternalBatteryCandidate,
  type ExternalBatteryDeviceEvent,
} from 'vescape-core'

import { Button } from '@/components/base/Button'
import { Text } from '@/components/base/Text'
import { Input } from '@/components/forms/Input'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme } from '@/constants/theme'
import { ExternalBatteryLinkPrompt } from '@/modules/battery/components/ExternalBatteryLinkPrompt'
import { ExternalBatteryReadings } from '@/modules/battery/components/ExternalBatteryReadings'
import { externalBatteryErrorCopy } from '@/modules/battery/lib/externalBattery'
import { useExternalBatteryStore } from '@/modules/battery/store/externalBatteryStore'
import { BoardChoice } from '@/screens/externalBatteries/BoardChoice'

const CHECKING = { phase: 'connecting', error: null, reading: null, rssi: null } as const

export function ExternalBatterySetup({
  device,
  initialBoardId,
  onSaved,
  onCancel,
}: {
  device: ExternalBatteryDeviceEvent
  initialBoardId: string | null
  onSaved: (batteryId: string) => void
  onCancel: () => void
}) {
  const batteries = useExternalBatteryStore((s) => s.batteries)
  const candidate = useExternalBatteryStore((s) =>
    s.candidate?.deviceId === device.id ? s.candidate : CHECKING,
  )
  const [isNew, setIsNew] = useState(false)
  const [name, setName] = useState(device.name ?? device.typeLabel)
  const [boardId, setBoardId] = useState(initialBoardId)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const unlinked = batteries.filter((battery) => !battery.linked && battery.type === device.type)
  const confirmed = candidate.reading !== null

  const keep = async (write: () => Promise<string | null>) => {
    setBusy(true)
    setFailed(false)
    // intentional-suppression: a rejected save is shown as the save error below.
    const batteryId = await write().catch(() => null)
    if (batteryId) return onSaved(batteryId)
    setBusy(false)
    setFailed(true)
  }

  return (
    <View style={styles.container}>
      <ExternalBatteryReadings
        connection={candidate}
        empty={
          candidate.error
            ? externalBatteryErrorCopy(candidate.error)
            : `Checking that ${device.name ?? device.typeLabel} answers with cell voltages…`
        }
      />
      {confirmed && unlinked.length > 0 && !isNew ? (
        <ExternalBatteryLinkPrompt
          batteries={unlinked}
          busy={busy}
          onLink={(batteryId) =>
            void keep(async () =>
              (await linkExternalBatteryCandidate(batteryId)) ? batteryId : null,
            )
          }
          onNew={() => setIsNew(true)}
        />
      ) : confirmed ? (
        <>
          <SettingsSectionTitle>Name</SettingsSectionTitle>
          <Input
            value={name}
            onChangeText={setName}
            editable={!busy}
            testID="external-battery-name"
          />
          <SettingsSectionTitle>Board</SettingsSectionTitle>
          <BoardChoice boardId={boardId} disabled={busy} onChange={setBoardId} />
          <Text style={styles.hint}>
            A battery on a board connects whenever that board is connected. You can change this
            later.
          </Text>
          <Button
            label="Save battery"
            loading={busy}
            disabled={name.trim() === ''}
            onPress={() => keep(() => saveExternalBatteryCandidate(name.trim(), boardId))}
            testID="external-battery-save"
          />
        </>
      ) : null}
      {failed ? <Text style={styles.error}>The battery could not be saved. Try again.</Text> : null}
      <Button label="Choose another" variant="secondary" disabled={busy} onPress={onCancel} />
    </View>
  )
}

const styles = StyleSheet.create({
  container: { gap: 12 },
  hint: { color: theme.neutral.textMuted, fontSize: 12, lineHeight: 17 },
  error: { color: theme.status.error.text, fontSize: 13, textAlign: 'center' },
})
