import { useEffect } from 'react'
import { setBoardSetupOpen } from 'vescape-core'

let openScreens = 0

export function openBoardSetup(): () => void {
  openScreens += 1
  if (openScreens === 1) setBoardSetupOpen(true)
  return () => {
    openScreens -= 1
    if (openScreens === 0) setBoardSetupOpen(false)
  }
}

export function useBoardSetup(): void {
  useEffect(openBoardSetup, [])
}
