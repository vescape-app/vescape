import { StyleSheet, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'

import { theme } from '@/constants/theme'
import { BoardScanPanel } from '@/modules/board/components/BoardScanPanel'
import { routes } from '@/navigation/routes'

export default function BoardScanScreen() {
  const { boardId } = useLocalSearchParams<{ boardId: string }>()

  return (
    <View style={styles.screen}>
      <BoardScanPanel
        exceptBoardId={boardId}
        onSelect={(device) =>
          router.replace({
            pathname: routes.editBoardLink,
            params: { boardId, bleId: device.id, bleName: device.name },
          })
        }
      />
    </View>
  )
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: theme.neutral.bg,
  },
})
