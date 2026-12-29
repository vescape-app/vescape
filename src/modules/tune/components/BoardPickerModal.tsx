import { Pressable, StyleSheet } from 'react-native'

import { Text } from '@/components/base/Text'
import { FadeCardModal } from '@/components/modals/FadeCardModal'
import { theme } from '@/constants/theme'
import type { Board } from '@/modules/board/store/boardStore'

interface BoardPickerModalProps {
  visible: boolean
  boards: Board[]
  onSelect: (board: Board) => void
  onRequestClose: () => void
  onClosed: () => void
}

export function BoardPickerModal({
  visible,
  boards,
  onSelect,
  onRequestClose,
  onClosed,
}: BoardPickerModalProps) {
  return (
    <FadeCardModal
      visible={visible}
      onRequestClose={onRequestClose}
      onClosed={onClosed}
      title="Copy to board"
    >
      {boards.length === 0 ? (
        <Text style={styles.emptyText}>No other boards available.</Text>
      ) : (
        boards.map((board) => (
          <Pressable key={board.id} style={styles.row} onPress={() => onSelect(board)}>
            <Text style={styles.rowText}>{board.name}</Text>
          </Pressable>
        ))
      )}
    </FadeCardModal>
  )
}

const styles = StyleSheet.create({
  row: {
    paddingVertical: 12,
    paddingHorizontal: 4,
    borderTopWidth: 1,
    borderTopColor: theme.neutral.border,
    minHeight: 44,
    justifyContent: 'center',
  },
  rowText: {
    color: theme.neutral.textSecondary,
    fontSize: 14,
    fontWeight: '700',
  },
  emptyText: {
    color: theme.neutral.textMuted,
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: 16,
  },
})
