import { useState } from 'react'
import { StyleSheet } from 'react-native'
import { CheckIcon } from 'phosphor-react-native'

import { InlineError } from '@/components/base/InlineError'
import { Input } from '@/components/forms/Input'
import { DialogActions } from '@/components/modals/DialogActions'
import { FadeCardModal } from '@/components/modals/FadeCardModal'
import { theme } from '@/constants/theme'

interface TextPromptModalProps {
  visible: boolean
  title: string
  placeholder?: string
  initialValue: string
  confirmLabel: string
  allowEmpty?: boolean
  loading?: boolean
  error?: string | null
  onConfirm: (value: string) => void
  onRequestClose: () => void
  onClosed?: () => void
}

export function TextPromptModal({
  visible,
  title,
  placeholder,
  initialValue,
  confirmLabel,
  allowEmpty = false,
  loading = false,
  error,
  onConfirm,
  onRequestClose,
  onClosed,
}: TextPromptModalProps) {
  const [text, setText] = useState(initialValue)
  const [prevVisible, setPrevVisible] = useState(visible)
  if (visible !== prevVisible) {
    setPrevVisible(visible)
    if (visible) setText(initialValue)
  }

  const confirm = () => {
    const trimmed = text.trim()
    if (allowEmpty || trimmed) onConfirm(trimmed)
  }

  return (
    <FadeCardModal
      visible={visible}
      onRequestClose={onRequestClose}
      onClosed={onClosed}
      dismissDisabled={loading}
      title={title}
      showClose={false}
      scrollable={false}
      footer={
        <DialogActions
          confirmLabel={confirmLabel}
          confirmIcon={CheckIcon}
          loading={loading}
          onConfirm={confirm}
          onCancel={onRequestClose}
        />
      }
    >
      <Input
        style={styles.input}
        value={text}
        onChangeText={setText}
        placeholder={placeholder}
        placeholderTextColor={theme.neutral.textDim}
        autoFocus
        selectTextOnFocus
        editable={!loading}
      />
      <InlineError message={error} />
    </FadeCardModal>
  )
}

const styles = StyleSheet.create({
  input: {
    fontSize: 16,
    fontWeight: '700',
  },
})
