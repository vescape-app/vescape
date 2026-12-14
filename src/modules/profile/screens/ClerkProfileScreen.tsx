import { useAuth } from '@clerk/expo'
import { UserProfileView } from '@clerk/expo/native'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, StyleSheet, View } from 'react-native'
import { revokeDeviceCredential } from 'vescape-core'

import { Button } from '@/components/base/Button'
import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import {
  resumeDeviceProvisioning,
  suspendDeviceProvisioning,
} from '@/modules/profile/lib/deviceProvisioning'
import { useDeviceAuthStore } from '@/modules/profile/store/deviceAuthStore'
import { routes } from '@/navigation/routes'

export function ClerkProfileScreen() {
  const router = useRouter()
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false })
  const setDeviceAuthStatus = useDeviceAuthStore((s) => s.setStatus)
  const openedSignedIn = useRef(false)
  const finishing = useRef(false)
  const [revokeFailed, setRevokeFailed] = useState(false)

  const leave = useCallback(() => {
    if (router.canGoBack()) router.back()
    else router.replace(routes.account)
  }, [router])

  const finishSignOut = useCallback(async () => {
    setRevokeFailed(false)
    try {
      await suspendDeviceProvisioning()
      await revokeDeviceCredential()
      setDeviceAuthStatus('idle')
      leave()
    } catch {
      setRevokeFailed(true)
    } finally {
      resumeDeviceProvisioning()
    }
  }, [leave, setDeviceAuthStatus])

  useEffect(() => {
    if (!isLoaded) return
    if (isSignedIn) {
      openedSignedIn.current = true
      return
    }
    if (openedSignedIn.current) {
      if (finishing.current) return
      finishing.current = true
      void finishSignOut()
    } else {
      leave()
    }
  }, [finishSignOut, isLoaded, isSignedIn, leave])

  if (revokeFailed) {
    return (
      <View style={styles.centered}>
        <Text style={styles.message}>
          You signed out, but this phone is still linked to your account and keeps syncing. Check
          your connection and try again.
        </Text>
        <Button label="Finish signing out" variant="primary" onPress={() => void finishSignOut()} />
        <Button label="Go back" variant="secondary" onPress={leave} />
      </View>
    )
  }

  if (!isLoaded || !isSignedIn) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={theme.neutral.textMuted} />
      </View>
    )
  }

  return (
    <View style={styles.container}>
      <UserProfileView isDismissible onDismiss={leave} style={styles.profile} />
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.neutral.bg,
  },
  profile: {
    flex: 1,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    padding: 32,
    backgroundColor: theme.neutral.bg,
  },
  message: {
    color: theme.neutral.textSecondary,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
})
