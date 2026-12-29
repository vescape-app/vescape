export interface BoardSwitchPort {
  stopTelemetryRecording(): void
  disconnect(): Promise<void>
  setActiveBoard(id: string): void
}

export async function switchBoard(
  currentBoardId: string | null,
  nextBoardId: string,
  { stopTelemetryRecording, disconnect, setActiveBoard }: BoardSwitchPort,
): Promise<void> {
  if (currentBoardId === nextBoardId) return

  stopTelemetryRecording()
  await disconnect()
  setActiveBoard(nextBoardId)
}

export interface BoardSwitchConnectPort {
  adoptSelectedBoard(id: string | null): void
  connect(id: string): Promise<boolean>
  activeBoardId(): string | null
  nativeSelectedBoardId(): string | null
}

export async function switchAndConnect(
  boardId: string,
  { adoptSelectedBoard, connect, activeBoardId, nativeSelectedBoardId }: BoardSwitchConnectPort,
): Promise<void> {
  adoptSelectedBoard(boardId)
  if (await connect(boardId)) return
  if (activeBoardId() === boardId) adoptSelectedBoard(nativeSelectedBoardId())
}
