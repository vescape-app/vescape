import { KeyboardAvoidingView, Platform, StyleSheet } from 'react-native'

import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { AddBoardWizard } from '@/modules/board/components/AddBoardWizard'
import { useAddBoardWizard } from '@/modules/board/hooks/useAddBoardWizard'
import { useBoardSetup } from '@/modules/board/hooks/useBoardSetup'

export default function AddBoardScreen() {
  const neutral = useResolvedNeutralColors()
  const wizard = useAddBoardWizard()
  useBoardSetup()

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { backgroundColor: neutral.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <AddBoardWizard wizard={wizard} />
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
})
