import { StyleSheet, View } from 'react-native'
import {
  clearAllBoardWarnings,
  devInjectBoardWarning,
  devReportCleanBoardWarning,
} from 'vescape-core'
import { useCallback } from 'react'

import { Button } from '@/components/base/Button'
import { Card } from '@/components/base/Card'
import { Text } from '@/components/base/Text'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme } from '@/constants/theme'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { EMPTY_WARNINGS, useBoardWarningsStore } from '@/modules/board/store/boardWarningsStore'

const DEV_WARNING_KIND = 'cell-spread'
const DEV_WARNING_BOARD_ID = 'dev-board'

export function BoardWarningProbe() {
  const warningBoardId = useBoardStore((s) => s.activeBoardId) ?? DEV_WARNING_BOARD_ID
  const boardWarnings = useBoardWarningsStore(
    (s) => s.warningsByBoard[warningBoardId] ?? EMPTY_WARNINGS,
  )

  const injectWarning = useCallback(
    (severity: 'warn' | 'critical') => {
      const payload = JSON.stringify({
        peakSpread: severity === 'critical' ? 0.27 : 0.12,
        worstGroup: 4,
        injectedAt: Date.now(),
      })
      void devInjectBoardWarning(warningBoardId, DEV_WARNING_KIND, severity, payload)
    },
    [warningBoardId],
  )

  const reportClean = useCallback(() => {
    void devReportCleanBoardWarning(warningBoardId, DEV_WARNING_KIND)
  }, [warningBoardId])

  const clearWarnings = useCallback(() => {
    void clearAllBoardWarnings(warningBoardId)
  }, [warningBoardId])

  return (
    <>
      <SettingsSectionTitle>Board Warnings</SettingsSectionTitle>
      <Card raised style={styles.card}>
        <Text variant="caption" tone="dim" style={styles.hint}>
          Injects a fake warning through the native registry (fire → persist → emit). Target board:{' '}
          {warningBoardId}
        </Text>
        <View style={styles.warningButtonRow}>
          <Button
            label="Inject warn"
            variant="caution"
            style={styles.warningButton}
            onPress={() => injectWarning('warn')}
          />
          <Button
            label="Inject critical"
            variant="destructive"
            style={styles.warningButton}
            onPress={() => injectWarning('critical')}
          />
        </View>
        <View style={styles.warningButtonRow}>
          <Button label="Report clean" style={styles.warningButton} onPress={reportClean} />
          <Button label="Clear all" style={styles.warningButton} onPress={clearWarnings} />
        </View>
        {boardWarnings.length === 0 ? (
          <Text variant="hint" tone="dim" style={styles.warningEmpty}>
            No warnings (mirror store empty)
          </Text>
        ) : (
          boardWarnings.map((warning) => (
            <View key={warning.kind} style={styles.warningRow}>
              <Text variant="detail" weight="700">
                {warning.kind} · {warning.severity}
              </Text>
              <Text style={styles.warningRowPayload} numberOfLines={1}>
                {warning.payloadJson}
              </Text>
            </View>
          ))
        )}
      </Card>
    </>
  )
}

const styles = StyleSheet.create({
  card: {
    padding: 14,
  },
  hint: {
    marginBottom: 10,
    lineHeight: 16,
  },
  warningButtonRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  warningButton: {
    flex: 1,
  },
  warningEmpty: {
    marginTop: 12,
  },
  warningRow: {
    marginTop: 12,
    gap: 2,
  },
  warningRowPayload: {
    color: theme.neutral.textDim,
    fontSize: 11,
    fontFamily: 'monospace',
  },
})
