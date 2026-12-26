import { StyleSheet, View } from 'react-native'
import { PlusIcon } from 'phosphor-react-native'
import type { ExternalBattery } from 'vescape-core'

import { Button } from '@/components/base/Button'
import { Text } from '@/components/base/Text'

export interface ExternalBatteryLinkPromptProps {
  batteries: Pick<ExternalBattery, 'id' | 'name'>[]
  busy: boolean
  onLink: (batteryId: string) => void
  onNew: () => void
}

export function ExternalBatteryLinkPrompt({
  batteries,
  busy,
  onLink,
  onNew,
}: ExternalBatteryLinkPromptProps) {
  return (
    <View style={styles.container}>
      <Text variant="label" weight="700">
        Is this a battery you already saved?
      </Text>
      <Text variant="paragraph" tone="secondary">
        These came from another phone and are not set up here yet. Compare the cell voltages if you
        are not sure.
      </Text>
      {batteries.map((battery) => (
        <Button
          key={battery.id}
          label={`This is ${battery.name}`}
          variant="secondary"
          disabled={busy}
          onPress={() => onLink(battery.id)}
          testID={`external-battery-link-${battery.id}`}
        />
      ))}
      <Button
        label="No, it is a new battery"
        icon={PlusIcon}
        variant="secondary"
        disabled={busy}
        onPress={onNew}
        testID="external-battery-new"
      />
    </View>
  )
}

const styles = StyleSheet.create({
  container: { gap: 8 },
})
