import type { Board, BoardsInReach, WatchSession } from 'vescape-core'

export type ConnectChoice =
  | { kind: 'takeOver' | 'takingOver' | 'switch'; text: string; boardId: string }
  | { kind: 'connect'; text: string }

type NamedBoard = Pick<Board, 'id' | 'name'>

export function getConnectChoice(
  activeBoard: NamedBoard,
  boards: readonly NamedBoard[],
  reach: BoardsInReach,
  watchSession: WatchSession | null,
): ConnectChoice {
  if (watchSession) {
    const { boardId, takingOver } = watchSession
    const name = boards.find((b) => b.id === boardId)?.name ?? 'the board'
    return takingOver
      ? { kind: 'takingOver', text: `Taking over ${name}…`, boardId }
      : { kind: 'takeOver', text: `Take over ${name} from watch`, boardId }
  }
  if (reach.boardIds.includes(activeBoard.id)) {
    return { kind: 'connect', text: `Connect to ${activeBoard.name}` }
  }
  const other = boards.find((b) => b.id === reach.switchBoardId && b.id !== activeBoard.id)
  if (other) return { kind: 'switch', text: `Switch to ${other.name}`, boardId: other.id }
  return { kind: 'connect', text: 'Connect to the board' }
}
