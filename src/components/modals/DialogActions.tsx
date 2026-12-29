import type { Icon } from 'phosphor-react-native'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/base/Button'
import type { ThemeColor } from '@/constants/theme'

interface DialogActionsProps {
  confirmLabel: string
  cancelLabel?: string
  confirmIcon?: Icon
  confirmAccent?: ThemeColor
  destructive?: boolean
  loading?: boolean
  onConfirm: () => Promise<void> | void
  onCancel: () => void
}

export function DialogActions({
  confirmLabel,
  cancelLabel = 'Cancel',
  confirmIcon,
  confirmAccent,
  destructive = false,
  loading = false,
  onConfirm,
  onCancel,
}: DialogActionsProps) {
  return (
    <View style={styles.actions}>
      <Button
        style={styles.action}
        label={cancelLabel}
        variant="secondary"
        disabled={loading}
        onPress={onCancel}
      />
      <Button
        style={styles.action}
        label={confirmLabel}
        icon={confirmIcon}
        accent={confirmAccent}
        variant={destructive ? 'destructive' : 'primary'}
        loading={loading}
        onPress={onConfirm}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 8,
  },
  action: {
    flex: 1,
  },
})
