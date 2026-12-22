import { useCallback, useState } from 'react'
import type { Permission } from 'react-native'
import { PermissionsAndroid, Platform } from 'react-native'

export type PermissionStatus = 'unknown' | 'granted' | 'denied'

export async function hasBackgroundLocation(): Promise<boolean> {
  if (Platform.OS !== 'android' || Platform.Version < 29) return true
  try {
    return await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.ACCESS_BACKGROUND_LOCATION)
  } catch {
    return false
  }
}

export async function ensureBackgroundLocation(): Promise<boolean> {
  if (await hasBackgroundLocation()) return true
  try {
    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.ACCESS_BACKGROUND_LOCATION,
    )
    return result === PermissionsAndroid.RESULTS.GRANTED
  } catch {
    return false
  }
}

const SCAN_PERMISSIONS: Permission[] = [
  PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
  PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
  PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
]

export function usePermissions(): {
  status: PermissionStatus
  request: () => Promise<void>
  refresh: () => Promise<void>
} {
  const [status, setStatus] = useState<PermissionStatus>('unknown')

  const refresh = useCallback(async () => {
    if (Platform.OS !== 'android') return
    try {
      const checks = await Promise.all(
        SCAN_PERMISSIONS.map((permission) => PermissionsAndroid.check(permission)),
      )
      setStatus(checks.every(Boolean) ? 'granted' : 'denied')
    } catch {
      setStatus('denied')
    }
  }, [])

  const request = useCallback(async () => {
    if (Platform.OS !== 'android') {
      setStatus('granted')
      return
    }

    try {
      const permissions = [...SCAN_PERMISSIONS]

      if (Platform.Version >= 33) {
        permissions.push(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS)
      }

      await PermissionsAndroid.requestMultiple(permissions)
      await refresh()
    } catch {
      setStatus('denied')
    }
  }, [refresh])

  return { status, request, refresh }
}
