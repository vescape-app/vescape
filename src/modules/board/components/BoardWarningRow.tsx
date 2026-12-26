import { StyleSheet, View } from 'react-native'
import type { BoardWarning } from 'vescape-core'

import { Text } from '@/components/base/Text'
import { fmtTimeAgo } from '@/helpers/format'
import { IssueCard } from '@/modules/board/components/IssueCard'
import { SEVERITY_LABEL, severityStatus } from '@/modules/board/constants/boardWarnings'
import {
  parseWarningDetail,
  warningDescription,
  warningTitle,
} from '@/modules/board/lib/boardWarnings'

interface BoardWarningRowProps {
  warning: BoardWarning
  dismissed: boolean
  onSetDismissed: (kind: string, dismissed: boolean) => void
}

export function BoardWarningRow({ warning, dismissed, onSetDismissed }: BoardWarningRowProps) {
  const hue = severityStatus(warning.severity)
  const detail = parseWarningDetail(warning.kind, warning.payloadJson)

  return (
    <IssueCard
      title={warningTitle(warning.kind)}
      hue={hue}
      chips={[
        dismissed ? { label: 'Dismissed' } : { label: SEVERITY_LABEL[warning.severity], hue },
      ]}
      dismissed={dismissed}
      onSetDismissed={(next) => onSetDismissed(warning.kind, next)}
      description={warningDescription(warning.kind)}
      timing={`First ${fmtTimeAgo(warning.firstDetectedAtMs)} · Last ${fmtTimeAgo(warning.lastDetectedAtMs)}`}
    >
      {detail.length > 0 && (
        <View style={styles.detail}>
          {detail.map((entry) => (
            <View key={entry.label} style={styles.detailRow}>
              <Text variant="hint" tone="muted" style={styles.detailLabel}>
                {entry.label}
              </Text>
              <Text variant="hint" tone="secondary" weight="700" style={styles.detailValue}>
                {entry.value}
              </Text>
            </View>
          ))}
        </View>
      )}
    </IssueCard>
  )
}

const styles = StyleSheet.create({
  detail: { gap: 4 },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  detailLabel: { flexShrink: 1 },
  detailValue: { fontVariant: ['tabular-nums'] },
})
