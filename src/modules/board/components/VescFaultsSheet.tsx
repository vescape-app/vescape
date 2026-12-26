import { ActivityIndicator, StyleSheet, View } from 'react-native'
import { WarningDiamondIcon } from 'phosphor-react-native'
import { readVescFaultLog, setVescFaultDismissed, type VescFaultOccurrence } from 'vescape-core'

import { Card } from '@/components/base/Card'
import { InlineError } from '@/components/base/InlineError'
import { Placeholder } from '@/components/base/Placeholder'
import { Text } from '@/components/base/Text'
import { VescFaultRow } from '@/modules/board/components/VescFaultRow'
import { theme } from '@/constants/theme'
import { useVescFaultsStore } from '@/modules/board/store/vescFaultsStore'
import { useAsyncAction } from '@/hooks/useAsyncAction'
import { useAsyncRead } from '@/hooks/useAsyncRead'
import { errorMessage } from '@/helpers/error'

interface VescFaultsSheetProps {
  boardId: string
  faults: VescFaultOccurrence[]
}

export function VescFaultsSheet({ boardId, faults }: VescFaultsSheetProps) {
  const log = useAsyncRead<string | null>(() => readVescFaultLog(boardId), null, boardId)
  const { run, error } = useAsyncAction<string>()
  const readError = useVescFaultsStore((state) => state.error)

  return (
    <View style={styles.list}>
      {faults.length === 0 ? (
        <View style={styles.empty}>
          <Placeholder
            icon={WarningDiamondIcon}
            title="No faults"
            description="No live faults recorded by Vescape."
          />
        </View>
      ) : (
        <View style={styles.faults}>
          {faults.map((fault) => (
            <VescFaultRow
              key={fault.id}
              fault={fault}
              onSetDismissed={(id, value) =>
                void run(
                  () => setVescFaultDismissed(id, value),
                  'Fault dismissal could not be saved.',
                  id,
                )
              }
            />
          ))}
        </View>
      )}
      <View style={styles.consoleSection}>
        <InlineError message={error ?? readError} />
        <View style={styles.consoleHeader}>
          <View style={styles.consoleCopy}>
            <Text variant="detail" weight="800">
              Controller fault log
            </Text>
            <Text variant="caption" tone="muted">
              Read when opened. Board must be connected and stopped.
            </Text>
          </View>
          {log.loading && <ActivityIndicator color={theme.status.caution.color} />}
        </View>
        <InlineError
          message={
            log.error ? errorMessage(log.error, 'Could not read controller fault log') : null
          }
        />
        {log.value != null && (
          <Card style={styles.consoleOutput}>
            <Text variant="caption" tone="secondary" style={styles.consoleText}>
              {log.value.trim() || '(no output)'}
            </Text>
          </Card>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  list: {
    gap: 16,
  },
  faults: {
    gap: 10,
  },
  empty: {
    paddingVertical: 12,
  },
  consoleSection: {
    gap: 8,
    paddingTop: 4,
  },
  consoleHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  consoleCopy: {
    flex: 1,
    gap: 3,
  },
  consoleOutput: {
    padding: 10,
  },
  consoleText: {
    fontFamily: 'monospace',
  },
})
