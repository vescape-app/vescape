import { StyleSheet, View } from 'react-native'
import { EngineIcon } from 'phosphor-react-native'
import type { BoardWarning } from 'vescape-core'

import { Button } from '@/components/base/Button'
import { InlineError } from '@/components/base/InlineError'
import { Placeholder } from '@/components/base/Placeholder'
import { BoardWarningRow } from '@/modules/board/components/BoardWarningRow'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { useBoardWarningsStore } from '@/modules/board/store/boardWarningsStore'
import { useAsyncAction } from '@/hooks/useAsyncAction'

interface BoardWarningsSheetProps {
  boardId: string
  warnings: BoardWarning[]
}

export function BoardWarningsSheet({ boardId, warnings }: BoardWarningsSheetProps) {
  const { run, error } = useAsyncAction<string>()
  const readError = useBoardWarningsStore((state) => state.error)
  const dismissedKinds = useBoardStore(
    (s) => s.boards.find((b) => b.id === boardId)?.dismissedWarnings ?? EMPTY_KINDS,
  )
  const setWarningDismissed = useBoardStore((s) => s.setWarningDismissed)
  const dismissAllWarnings = useBoardStore((s) => s.dismissAllWarnings)

  if (warnings.length === 0 && !readError) {
    return (
      <View style={styles.empty}>
        <Placeholder icon={EngineIcon} title="No warnings" description="This board is clean." />
      </View>
    )
  }

  const active = warnings.filter((w) => !dismissedKinds.includes(w.kind))
  const dismissed = warnings.filter((w) => dismissedKinds.includes(w.kind))

  return (
    <View style={styles.list}>
      {warnings.length === 0 ? (
        <Placeholder icon={EngineIcon} title="Warnings unavailable" description={readError ?? ''} />
      ) : null}
      {[...active, ...dismissed].map((warning) => (
        <BoardWarningRow
          key={warning.kind}
          warning={warning}
          dismissed={dismissedKinds.includes(warning.kind)}
          onSetDismissed={(kind, value) =>
            void run(
              () => setWarningDismissed(boardId, kind, value),
              'Warning dismissal could not be saved.',
              kind,
            )
          }
        />
      ))}
      {active.length > 1 && (
        <Button
          label="Dismiss all"
          variant="secondary"
          onPress={() =>
            void run(
              () =>
                dismissAllWarnings(
                  boardId,
                  active.map((w) => w.kind),
                ),
              'Warning dismissals could not be saved.',
              'all',
            )
          }
        />
      )}
      <InlineError message={error ?? readError} />
    </View>
  )
}

const EMPTY_KINDS: string[] = []

const styles = StyleSheet.create({
  list: {
    gap: 10,
  },
  empty: {
    paddingVertical: 12,
  },
})
