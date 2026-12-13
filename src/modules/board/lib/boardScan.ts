import { getVirtualHubSettings } from 'vescape-core'

import type { PermissionStatus } from '@/modules/settings/hooks/usePermissions'

export function canScanForBoards(permission: PermissionStatus): boolean {
  if (permission === 'granted') return true
  return permission === 'denied' && getVirtualHubSettings().available
}
