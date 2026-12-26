import { useState } from 'react'
import { StyleSheet } from 'react-native'
import { CaretDownIcon } from 'phosphor-react-native'
import type { VescFaultOccurrence } from 'vescape-core'

import { InlineError } from '@/components/base/InlineError'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { theme } from '@/constants/theme'
import { fmtTimeAgo } from '@/helpers/format'
import { IssueCard } from '@/modules/board/components/IssueCard'
import { VescFaultCaptureSection } from '@/modules/board/components/VescFaultCaptureSection'
import { useVescFaultCapture } from '@/modules/board/hooks/useVescFaultCapture'
import { faultInfo } from '@/modules/board/lib/vescFaults'

interface VescFaultRowProps {
  fault: VescFaultOccurrence
  onSetDismissed: (id: string, dismissed: boolean) => void
}

export function VescFaultRow({ fault, onSetDismissed }: VescFaultRowProps) {
  const [expanded, setExpanded] = useState(false)
  const { dismissed, clearedAtMs } = fault
  const { title, description } = faultInfo(fault.code)
  const { capture, loading, error } = useVescFaultCapture(fault.id, expanded)
  const occurred = `Occurred ${fmtTimeAgo(fault.occurredAtMs)}`

  return (
    <IssueCard
      title={title}
      hue={theme.status.caution}
      chips={[
        { label: `Code ${fault.code}` },
        ...(clearedAtMs == null ? [{ label: 'Active', hue: theme.status.caution }] : []),
        ...(dismissed ? [{ label: 'Dismissed' }] : []),
      ]}
      dismissed={dismissed}
      onSetDismissed={(next) => onSetDismissed(fault.id, next)}
      description={description}
      timing={clearedAtMs == null ? occurred : `${occurred} · cleared ${fmtTimeAgo(clearedAtMs)}`}
    >
      <Touchable
        style={styles.expand}
        onPress={() => setExpanded((prev) => !prev)}
        expanded={expanded}
        accessibilityLabel={`${expanded ? 'Hide' : 'Show'} telemetry capture for ${title}`}
      >
        <Text variant="caption" weight="800" tone="muted" style={styles.expandLabel}>
          {expanded ? 'Hide capture' : 'Telemetry capture'}
        </Text>
        <CaretDownIcon
          size={14}
          weight="bold"
          color={theme.neutral.textMuted}
          style={expanded ? styles.caretOpen : undefined}
        />
      </Touchable>

      <InlineError message={expanded ? error : null} />
      {expanded && !error ? <VescFaultCaptureSection capture={capture} loading={loading} /> : null}
    </IssueCard>
  )
}

const styles = StyleSheet.create({
  expand: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingVertical: 4,
  },
  expandLabel: { textTransform: 'uppercase', letterSpacing: 0.4 },
  caretOpen: { transform: [{ rotate: '180deg' }] },
})
