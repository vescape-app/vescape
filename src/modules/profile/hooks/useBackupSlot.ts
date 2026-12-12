import { useUser } from '@clerk/expo'

import { useDeviceAccountReady } from '@/modules/profile/hooks/useDeviceAccountReady'
import { backupSlotFromSyncStatus, type BackupSlot } from '@/modules/profile/lib/backupSlot'
import { useSyncStatusStore } from '@/modules/profile/store/syncStatusStore'

export function useBackupSlot(): BackupSlot {
  const { isSignedIn } = useUser()
  const deviceReady = useDeviceAccountReady()
  const status = useSyncStatusStore((s) => s.status)
  return backupSlotFromSyncStatus(Boolean(isSignedIn) || deviceReady, status)
}
