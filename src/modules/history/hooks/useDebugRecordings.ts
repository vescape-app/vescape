import * as Sharing from 'expo-sharing'
import {
  deleteDebugRecording,
  exportDebugRecording,
  listBundledDebugFixtures,
  listDebugRecordings,
  startDebugReplay,
  type DebugFixture,
  type DebugRecording,
} from 'vescape-core'

import { errorMessage } from '@/helpers/error'
import { useAsyncAction } from '@/hooks/useAsyncAction'
import { useAsyncRead } from '@/hooks/useAsyncRead'
import { useBleStore } from '@/modules/board/store/bleStore'

type Operation = 'export' | 'delete' | 'replay'
type ActionKey = `${Operation}:${string}`

const NO_RECORDINGS: { recordings: DebugRecording[]; fixtures: DebugFixture[] } = {
  recordings: [],
  fixtures: [],
}

async function readRecordings() {
  const [recordings, fixtures] = await Promise.all([
    listDebugRecordings(),
    listBundledDebugFixtures(),
  ])
  return { recordings, fixtures }
}

export function useDebugRecordings() {
  const enabled = useBleStore((state) => state.recordDebugSession)
  const setEnabled = useBleStore((state) => state.setRecordDebugSession)
  const read = useAsyncRead(readRecordings, NO_RECORDINGS, 'recordings')
  const action = useAsyncAction<ActionKey>()

  const exportRecording = (name: string) =>
    action.run(
      async () => {
        const file = await exportDebugRecording(name)
        await Sharing.shareAsync(file.uri, {
          mimeType: 'application/x-ndjson',
          dialogTitle: 'Export debug recording',
        })
      },
      (cause) => errorMessage(cause, 'Could not export debug recording'),
      `export:${name}`,
    )

  const deleteRecording = (name: string) =>
    action.run(
      async () => {
        await deleteDebugRecording(name)
        read.reload()
      },
      (cause) => errorMessage(cause, 'Could not delete debug recording'),
      `delete:${name}`,
    )

  const replayRecording = (name: string) =>
    action.run(
      () => startDebugReplay(name),
      (cause) => errorMessage(cause, 'Could not start replay'),
      `replay:${name}`,
    )

  return {
    enabled,
    setEnabled,
    ...read.value,
    loading: read.loading,
    error:
      action.error ??
      (read.error ? errorMessage(read.error, 'Could not load debug recordings') : null),
    busy: action.pending,
    isPending: (operation: Operation, name: string) =>
      action.pendingKeys.includes(`${operation}:${name}`),
    refresh: () => {
      action.clearError()
      read.reload()
    },
    exportRecording,
    replayRecording,
    deleteRecording,
  }
}
