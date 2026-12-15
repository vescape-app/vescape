import { BOARD_QUICK_CONTROLS, type BoardQuickControl } from 'vescape-core'

export interface PinnedBoardControlsAvailability {
  hasCompatibleProfiles: boolean
  quickControlsEnabled: boolean
}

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

export function visiblePinnedBoardControls(
  pinned: readonly BoardQuickControl[],
  availability: PinnedBoardControlsAvailability,
): BoardQuickControl[] {
  return orderPinnedBoardControls(pinned).filter((control) => {
    switch (control) {
      case 'tune':
        return availability.hasCompatibleProfiles
      case 'lights':
      case 'tilt':
      case 'move':
        return availability.quickControlsEnabled
      case 'legal':
        return true
    }
  })
}
