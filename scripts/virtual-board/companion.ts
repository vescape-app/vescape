import { createHash } from 'crypto'

/** @parity /modules/vescape-core/android/src/debug/java/expo/modules/vescapecore/virtualboard/VirtualBoards.kt `companionAddress` */
export function companionAddress(boardId: string): string {
  const digest = createHash('sha256').update(boardId).digest().subarray(0, 5)
  return ['02', ...[...digest].map((byte) => byte.toString(16).padStart(2, '0'))]
    .join(':')
    .toUpperCase()
}
