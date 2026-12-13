import { KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { AddBoardWizard } from '@/modules/board/components/AddBoardWizard'
import { theme } from '@/constants/theme'
import { useAddBoardWizard } from '@/modules/board/hooks/useAddBoardWizard'
import { useLinkTimelineAutoScroll } from '@/modules/board/hooks/useLinkTimelineAutoScroll'

export default function AddBoardScreen() {
  const wizard = useAddBoardWizard()
  const { scrollRef, onActiveStepIndexChange } = useLinkTimelineAutoScroll()

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <View style={styles.content}>
          <AddBoardWizard
            wizard={wizard}
            scrollRef={scrollRef}
            onLinkActiveStepIndexChange={onActiveStepIndexChange}
          />
        </View>
      </SafeAreaView>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
    backgroundColor: theme.neutral.bg,
  },
  container: {
    flex: 1,
  },
  content: {
    flex: 1,
    padding: 16,
    gap: 10,
  },
})
