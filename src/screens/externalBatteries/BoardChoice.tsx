import { Select } from '@/components/forms/Select'
import { useBoardStore } from '@/modules/board/store/boardStore'

const STANDALONE = ''

export function BoardChoice({
  boardId,
  disabled,
  onChange,
}: {
  boardId: string | null
  disabled?: boolean
  onChange: (boardId: string | null) => void
}) {
  const boards = useBoardStore((s) => s.boards)
  return (
    <Select
      options={[
        { label: 'Standalone, no board', value: STANDALONE },
        ...boards.map((board) => ({ label: board.name, value: board.id })),
      ]}
      value={boardId ?? STANDALONE}
      onChange={(value) => onChange(value === STANDALONE ? null : value)}
      disabled={disabled}
      testID="external-battery-board"
    />
  )
}
