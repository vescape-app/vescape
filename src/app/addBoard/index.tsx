import { KeyboardAvoidingView, Platform, StyleSheet } from 'react-native'

import { theme } from '@/constants/theme'
import { AddBoardWizard } from '@/modules/board/components/AddBoardWizard'
import { useAddBoardWizard } from '@/modules/board/hooks/useAddBoardWizard'

export default function AddBoardScreen() {
  const wizard = useAddBoardWizard()

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <AddBoardWizard wizard={wizard} />
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: theme.neutral.bg,
  },
})
