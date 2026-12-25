import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { ArrowsClockwiseIcon, CheckIcon, MagnifyingGlassIcon } from 'phosphor-react-native'
import { useShallow } from 'zustand/react/shallow'

import { boardLinkTop, BoardLinkTimeline } from '@/modules/board/components/BoardLinkTimeline'
import { PageScrollView } from '@/components/base/PageScrollView'
import { Button } from '@/components/base/Button'
import { FLOATING_ACTION_CLEARANCE, FloatingAction } from '@/components/controls/FloatingAction'
import { useBoardLink } from '@/modules/board/hooks/useBoardLink'
import { useBoardSetup } from '@/modules/board/hooks/useBoardSetup'
import { routes } from '@/navigation/routes'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { theme } from '@/constants/theme'

export default function BoardLinkScreen() {
  const {
    boardId,
    bleId: routeBleId,
    bleName,
  } = useLocalSearchParams<{
    boardId: string
    bleId?: string
    bleName?: string
  }>()
  const { board, updateBoard } = useBoardStore(
    useShallow((s) => ({
      board: s.boards.find((b) => b.id === boardId),
      updateBoard: s.updateBoard,
    })),
  )

  const [bleId] = useState(() => routeBleId ?? board?.link?.bleId ?? null)
  const existingLink = board?.link ?? null

  const link = useBoardLink(bleId, boardId)
  useBoardSetup()
  const [saving, setSaving] = useState(false)
  const [height, setHeight] = useState(0)

  const handleSave = async () => {
    if (!board || !link.selectedLink) return
    setSaving(true)
    try {
      await updateBoard({ ...board, link: link.selectedLink })
      router.back()
    } catch (err) {
      console.log('[board-link] save failed', err)
    } finally {
      setSaving(false)
    }
  }

  const scanNewDevice = () => {
    router.replace({ pathname: routes.addBoardScan, params: { boardId } })
  }

  const deviceLabel = board?.name?.trim() || bleName || bleId || 'Board'

  return (
    <View style={styles.container} onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>
      <PageScrollView
        contentContainerStyle={[styles.content, { paddingTop: boardLinkTop(height) }]}
      >
        {bleId != null && height > 0 ? (
          <BoardLinkTimeline
            phase={link.phase}
            progress={link.progress}
            candidates={link.candidates}
            selected={link.selected}
            linked={link.selectedLink !== null}
            onSelect={link.select}
            deviceLabel={deviceLabel}
            testIDPrefix="board-link"
            failureNote={existingLink ? 'Existing link kept. Your board still works' : undefined}
          />
        ) : null}
      </PageScrollView>
      <FloatingAction>
        {link.phase === 'failed' ? (
          <Button
            label="Scan new device"
            variant="secondary"
            icon={MagnifyingGlassIcon}
            onPress={scanNewDevice}
            testID="board-link-choose-another"
          />
        ) : null}
        {link.phase === 'failed' ? (
          <Button
            label="Retry"
            variant="accent"
            icon={ArrowsClockwiseIcon}
            onPress={link.retry}
            testID="board-link-retry"
          />
        ) : null}
        {link.selectedLink ? (
          <Button
            label="Done"
            variant="success"
            icon={CheckIcon}
            onPress={handleSave}
            loading={saving}
            testID="board-link-save"
          />
        ) : null}
      </FloatingAction>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.neutral.bg,
  },
  content: {
    flexGrow: 1,
    paddingHorizontal: 16,
    paddingBottom: FLOATING_ACTION_CLEARANCE,
  },
})
