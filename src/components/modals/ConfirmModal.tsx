import { StyleSheet } from 'react-native'

import { InlineError } from '@/components/base/InlineError'
import { Text } from '@/components/base/Text'
import { DialogActions } from '@/components/modals/DialogActions'
import { FadeCardModal } from '@/components/modals/FadeCardModal'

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
      <Text variant="paragraph" tone="secondary">
        {message}
      </Text>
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
})
