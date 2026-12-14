import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { useBoardStore } from '@/modules/board/store/boardStore'
import { refreshGpsDemand } from '@/bootstrap/liveStateSync'
import { usePermissions } from '@/modules/settings/hooks/usePermissions'
import { useBoardConnection } from '@/modules/board/hooks/useBoardConnection'
import { reportUiError } from '@/modules/diagnostics/uiDiagnostics'
import { MainScreen } from '@/screens/main/MainScreen'
import { theme } from '@/constants/theme'

export default function IndexRoute() {
  const load = useBoardStore((s) => s.load)
  const boardsLoaded = useBoardStore((s) => s.hasLoaded)
  const [boardLoadFailed, setBoardLoadFailed] = useState(false)
  const { status: permStatus, request } = usePermissions()

  const connection = useBoardConnection()

  useEffect(() => {
    void load().catch((error: unknown) => {
      reportUiError(error, 'home_load_boards')
      setBoardLoadFailed(true)
    })
  }, [load])

  useEffect(() => {
    void request()
  }, [request])

  useEffect(() => {
    if (permStatus === 'granted') {
      refreshGpsDemand()
    }
  }, [permStatus])

  return (
    <View style={styles.container}>
      <MainScreen
        activeBoard={connection.activeBoard}
        activeBoardId={connection.activeBoardId}
        boards={connection.boards}
        boardsSettled={boardsLoaded || boardLoadFailed}
        bleStatus={connection.bleStatus}
        onStopScan={connection.handleCancel}
        onRetryConnect={connection.handleRetryConnect}
        onSelectBoard={(id) => void connection.handleSelectBoard(id)}
        onAddBoard={connection.handleAddBoard}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.neutral.surfaceDeep,
  },
})
