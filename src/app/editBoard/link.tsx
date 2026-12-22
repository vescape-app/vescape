import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { router, useLocalSearchParams } from 'expo-router'
import { useHeaderHeight } from 'expo-router/build/react-navigation/elements'
import { useShallow } from 'zustand/react/shallow'

import { BoardLinkTimeline } from '@/modules/board/components/BoardLinkTimeline'
import { IconHero } from '@/components/settings/IconHero'
import { PageScrollView } from '@/components/base/PageScrollView'
import { Button } from '@/components/base/Button'
import { useBoardLink } from '@/modules/board/hooks/useBoardLink'
import { useLinkTimelineAutoScroll } from '@/modules/board/hooks/useLinkTimelineAutoScroll'
import { routes } from '@/navigation/routes'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { theme } from '@/constants/theme'
import { BOARD_LINK_ICONS } from '@/modules/board/constants/boardHeaderIcons'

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
  const [saving, setSaving] = useState(false)
  const { scrollRef, onTimelineLayout, onActiveStepIndexChange } =
    useLinkTimelineAutoScroll(useHeaderHeight())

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
    router.push({ pathname: routes.addBoardScan, params: { boardId } })
  }

  const deviceLabel = board?.name?.trim() || bleName || bleId || 'Board'

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <PageScrollView ref={scrollRef} contentContainerStyle={styles.content}>
        <IconHero
          icons={BOARD_LINK_ICONS}
          title={deviceLabel}
          description="Linking your board over Bluetooth"
        />
        <View style={styles.timeline} onLayout={onTimelineLayout}>
          {bleId != null ? (
            <BoardLinkTimeline
              phase={link.phase}
              progress={link.progress}
              candidates={link.candidates}
              selected={link.selected}
              onSelect={link.select}
              deviceLabel={deviceLabel}
              hideHeader
              bleId={bleId}
              testIDPrefix="board-link"
              failureNote={existingLink ? 'Existing link kept. Your board still works' : undefined}
              onActiveStepIndexChange={onActiveStepIndexChange}
            />
          ) : null}
        </View>
      </PageScrollView>

      {link.phase === 'failed' ? (
        <View style={[styles.footer, styles.actionRow]}>
          <Button
            style={styles.actionButton}
            label="Scan new device"
            variant="secondary"
            onPress={scanNewDevice}
            testID="board-link-choose-another"
          />
          <Button
            style={styles.actionButton}
            label="Retry"
            variant="tune"
            onPress={link.retry}
            testID="board-link-retry"
          />
        </View>
      ) : (
        <View style={styles.footer}>
          <Button
            label="Done"
            variant="tune"
            onPress={handleSave}
            disabled={link.phase !== 'picking' || link.selectedLink == null || link.isFinalizing}
            loading={saving || link.isFinalizing}
            testID="board-link-save"
          />
        </View>
      )}
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.neutral.bg,
  },
  content: {
    flexGrow: 1,
    padding: 16,
  },
  timeline: {
    flex: 1,
    justifyContent: 'center',
  },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 24,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  actionButton: {
    flex: 1,
  },
})
