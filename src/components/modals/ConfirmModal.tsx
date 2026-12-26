import { StyleSheet } from 'react-native'

import { InlineError } from '@/components/base/InlineError'
import { Text } from '@/components/base/Text'
import { DialogActions } from '@/components/modals/DialogActions'
import { FadeCardModal } from '@/components/modals/FadeCardModal'
import { theme } from '@/constants/theme'

interface ConfirmModalProps {
  visible: boolean
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
  loading?: boolean
  error?: string | null
  onConfirm: () => Promise<void> | void
  onCancel: () => void
  onClosed?: () => void
}

export function ConfirmModal({
  visible,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel,
  destructive,
  loading,
  error,
  onConfirm,
  onCancel,
  onClosed,
}: ConfirmModalProps) {
  return (
    <FadeCardModal
      visible={visible}
      onRequestClose={onCancel}
      onClosed={onClosed}
      dismissDisabled={loading}
      title={title}
      showClose={false}
      scrollable={false}
      cardStyle={styles.card}
      footer={
        <DialogActions
          confirmLabel={confirmLabel}
          cancelLabel={cancelLabel}
          destructive={destructive}
          loading={loading}
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      }
    >
      <Text style={styles.message}>{message}</Text>
      <InlineError message={error} />
    </FadeCardModal>
  )
}

const styles = StyleSheet.create({
  card: {
    maxWidth: 320,
    padding: 20,
    gap: 12,
  },
  message: {
    color: theme.neutral.textSecondary,
    fontSize: 13,
    fontWeight: '500',
    lineHeight: 18,
  },
})
