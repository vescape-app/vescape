import { StyleSheet, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'

import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { BoardScanPanel } from '@/modules/board/components/BoardScanPanel'
import { useBoardSetup } from '@/modules/board/hooks/useBoardSetup'
import { routes } from '@/navigation/routes'

export default function BoardScanScreen() {
  const neutral = useResolvedNeutralColors()
  const { boardId } = useLocalSearchParams<{ boardId: string }>()
  useBoardSetup()

  return (
    <View style={[styles.screen, { backgroundColor: neutral.bg }]}>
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
  },
})
