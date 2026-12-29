import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'

import { Text } from '@/components/base/Text'

export function Row({ children }: { children: ReactNode }) {
  return <View style={styles.row}>{children}</View>
}

export function Cell({ children }: { children?: ReactNode }) {
  return <View style={styles.cell}>{children}</View>
}

export function SizeLabel({ children }: { children: ReactNode }) {
  return (
    <Text variant="micro" tone="muted" weight="700" style={styles.sizeLabel}>
      {children}
    </Text>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  cell: { flex: 1 },
  sizeLabel: { fontFamily: 'monospace', marginTop: 4 },
})
