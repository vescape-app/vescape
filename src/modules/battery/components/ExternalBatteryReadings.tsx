import { useMemo } from 'react'
import { StyleSheet, View } from 'react-native'
import { BatteryWarningVerticalIcon } from 'phosphor-react-native'
import type { ExternalBatteryConnection } from 'vescape-core'

import { Placeholder } from '@/components/base/Placeholder'
import { SignalStrength } from '@/components/base/SignalStrength'
import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import { fmtTimeAgo } from '@/helpers/format'
import { BmsCellVoltagesView } from '@/modules/battery/components/BmsCellVoltages'
import { summarizeBms } from '@/modules/battery/lib'

export interface ExternalBatteryReadingsProps {
  connection: Pick<ExternalBatteryConnection, 'phase' | 'reading' | 'rssi'>
  empty: string
}

export function ExternalBatteryReadings({ connection, empty }: ExternalBatteryReadingsProps) {
  const { phase, reading, rssi } = connection
  const summary = useMemo(
    () => (reading ? summarizeBms({ cellVoltages: reading.cellVoltages, balancing: [] }) : null),
    [reading],
  )

  if (!reading || !summary) {
    return <Placeholder icon={BatteryWarningVerticalIcon} description={empty} compact />
  }

  const stale = phase !== 'live'
  return (
    <View style={styles.container}>
      {stale ? (
        <Text style={styles.stale}>
          {`Stale reading, not live. Received: ${fmtTimeAgo(reading.capturedAtMs)}`}
        </Text>
      ) : rssi !== null ? (
        <View style={styles.signal}>
          <Text style={styles.signalLabel}>Signal</Text>
          <SignalStrength rssi={rssi} />
        </View>
      ) : null}
      <View style={stale && styles.staleCells}>
        <BmsCellVoltagesView summary={summary} />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: { gap: 10 },
  stale: {
    color: theme.status.caution.text,
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
  signal: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  signalLabel: { color: theme.neutral.textMuted, fontSize: 12 },
  staleCells: { opacity: 0.45 },
})
