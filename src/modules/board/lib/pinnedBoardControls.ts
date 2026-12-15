import { BOARD_QUICK_CONTROLS, type BoardQuickControl } from 'vescape-core'

export function orderPinnedBoardControls(
  pinned: readonly BoardQuickControl[],
): BoardQuickControl[] {
  const set = new Set(pinned)
  return BOARD_QUICK_CONTROLS.filter((control) => set.has(control))
}

export function togglePinnedBoardControl(
  pinned: readonly BoardQuickControl[],
  control: BoardQuickControl,
): BoardQuickControl[] {
  const set = new Set(pinned)
  if (set.has(control)) {
    set.delete(control)
  } else {
    set.add(control)
  }
  return BOARD_QUICK_CONTROLS.filter((item) => set.has(item))
}
