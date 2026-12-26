import { StyleSheet } from 'react-native'
import { Card } from '@/components/base/Card'
import { Text } from '@/components/base/Text'

import { ControlDetailLayout } from '@/modules/board/components/ControlDetailLayout'
import { BoardConfigSection } from '@/modules/board/components/BoardConfigSection'
import { STATE_CONFIG_ROWS } from '@/modules/board/constants/boardConfigRows'
import { useBleStore } from '@/modules/board/store/bleStore'
import { theme } from '@/constants/theme'
import { DASH } from '@/helpers/format'

export function StateScreen() {
  const hasLiveTelemetry = useBleStore((s) => s.lastTelemetryAt != null)

  return (
    <ControlDetailLayout title="State" controlId="state">
      <Card raised padding="lg" style={styles.card}>
        <Text variant="caption" tone="secondary" weight="600" style={styles.label}>
          BOARD STATE
        </Text>
        <Text variant="hero" weight="600" mono>
          {hasLiveTelemetry ? 'LIVE' : DASH}
        </Text>
      </Card>
      <BoardConfigSection rows={STATE_CONFIG_ROWS} />
    </ControlDetailLayout>
  )
}

const styles = StyleSheet.create({
  card: {
    gap: theme.space.sm,
  },
  label: {
    letterSpacing: 0.5,
  },
})
