import type { ExternalBattery, ExternalBatteryError } from 'vescape-core'

export interface ExternalBatteryStatus {
  label: string
  detail: string | null
}

type StatusInput = Pick<ExternalBattery, 'typeLabel' | 'linked' | 'phase' | 'error'>

export function externalBatteryStatus(battery: StatusInput): ExternalBatteryStatus {
  if (battery.typeLabel === null) {
    return {
      label: 'Not supported',
      detail: 'This app version cannot read this type of battery. Update Vescape to use it.',
    }
  }
  if (!battery.linked) {
    return {
      label: 'Not set up on this phone',
      detail: 'This battery was added on another phone. Find it once to use it here.',
    }
  }
  switch (battery.phase) {
    case 'live':
      return { label: 'Live', detail: null }
    case 'connecting':
      return battery.error
        ? { label: 'Not connected', detail: externalBatteryErrorCopy(battery.error) }
        : { label: 'Connecting…', detail: null }
    case 'idle':
      return { label: 'Not connected', detail: null }
  }
}

export function externalBatteryErrorCopy(error: ExternalBatteryError): string {
  switch (error) {
    case 'bluetooth-unavailable':
      return 'Bluetooth is off or unavailable.'
    case 'connect-failed':
      return 'Could not connect. Move closer, and close any other app that uses this battery.'
    case 'disconnected':
      return 'The battery disconnected. Vescape keeps trying to reconnect.'
    case 'profile-missing':
      return 'This device does not offer the battery readings Vescape expects.'
    case 'timeout':
      return 'The battery did not answer in time.'
  }
}

export function savedBoardId(
  battery: Pick<ExternalBattery, 'boardId'>,
  boards: readonly { id: string }[],
): string | null {
  return boards.some((board) => board.id === battery.boardId) ? battery.boardId : null
}
