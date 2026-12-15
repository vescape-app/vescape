import { useMemo } from 'react'
import { StyleSheet, View } from 'react-native'
import { BatteryWarningVerticalIcon } from 'phosphor-react-native'
import type { ExternalBatteryConnection } from 'vescape-core'

import { Banner } from '@/components/base/Banner'
import { Placeholder } from '@/components/base/Placeholder'
import { SignalStrength } from '@/components/base/SignalStrength'
import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import { fmtTimeAgo } from '@/helpers/format'
import { useMinuteNow } from '@/hooks/useMinuteNow'
import { BmsCellVoltagesView } from '@/modules/battery/components/BmsCellVoltages'
import { summarizeBms } from '@/modules/battery/lib'
import { externalBatteryErrorCopy } from '@/modules/battery/lib/externalBattery'

export interface ExternalBatteryReadingsProps {
  connection: Pick<ExternalBatteryConnection, 'phase' | 'error' | 'reading' | 'rssi'>
  empty: string
}

export function ExternalBatteryReadings({ connection, empty }: ExternalBatteryReadingsProps) {
  const { phase, error, reading, rssi } = connection
  const stale = phase !== 'live'
  const nowMs = useMinuteNow(stale && reading !== null, reading?.capturedAtMs ?? null)
  const summary = useMemo(
    () => (reading ? summarizeBms({ cellVoltages: reading.cellVoltages, balancing: [] }) : null),
    [reading],
  )

  if (!reading || !summary) {
    return <Placeholder icon={BatteryWarningVerticalIcon} description={empty} compact />
  }

  const age = fmtTimeAgo(reading.capturedAtMs, nowMs)
  return (
    <View style={styles.container}>
      {stale ? (
        <Banner
          variant={error ? 'warning' : 'info'}
          title={`Last reading ${age === 'now' ? 'moments ago' : age}`}
          message={
            error
              ? externalBatteryErrorCopy(error)
              : phase === 'connecting'
                ? 'Connecting to the battery…'
                : 'The battery is not connected.'
          }
        />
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
  signal: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  signalLabel: { color: theme.neutral.textMuted, fontSize: 12 },
  staleCells: { opacity: 0.45 },
})
