import type { MainViewState } from '@/screens/main/mainViewState'

export type BackAction =
  'closePanel' | 'exitMap' | 'returnToLive' | 'cancelTrim' | 'exitHistory' | 'warnExit' | 'exitApp'

export function decideBack({
  mode,
  panelOpen,
  trimming,
  exitArmed,
}: {
  mode: MainViewState
  panelOpen: boolean
  trimming: boolean
  exitArmed: boolean
}): BackAction {
  switch (mode) {
    case 'map':
      return panelOpen ? 'closePanel' : 'exitMap'
    case 'weather':
    case 'legalLimits':
      return 'returnToLive'
    case 'history':
      return trimming ? 'cancelTrim' : 'exitHistory'
    case 'telemetry':
      return exitArmed ? 'exitApp' : 'warnExit'
  }
}
