import type { Board, BoardsInReach } from 'vescape-core'

export interface ConnectChoice {
  text: string
  switchBoardId: string | null
}

type NamedBoard = Pick<Board, 'id' | 'name'>

export function getConnectChoice(
  activeBoard: NamedBoard,
  boards: readonly NamedBoard[],
  reach: BoardsInReach,
): ConnectChoice {
  if (reach.boardIds.includes(activeBoard.id)) {
    return { text: `Connect to ${activeBoard.name}`, switchBoardId: null }
  }
  const other = boards.find((b) => b.id === reach.switchBoardId && b.id !== activeBoard.id)
  if (other) return { text: `Switch to ${other.name}`, switchBoardId: other.id }
  return { text: 'Connect to the board', switchBoardId: null }
}
