import { useAuth, useSession } from '@clerk/expo'
import { UserProfileView } from '@clerk/expo/native'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { XIcon } from 'phosphor-react-native'
import { ActivityIndicator, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { revokeDeviceCredential } from 'vescape-core'

import { Button } from '@/components/base/Button'
import { IconButton } from '@/components/base/IconButton'
import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import {
  resumeDeviceProvisioning,
  suspendDeviceProvisioning,
} from '@/modules/profile/lib/deviceProvisioning'
import { profileSessionAction } from '@/modules/profile/lib/profileSession'
import { useDeviceAuthStore } from '@/modules/profile/store/deviceAuthStore'
import { routes } from '@/navigation/routes'

export function ClerkProfileScreen() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false })
  const { session } = useSession()
  const setDeviceAuthStatus = useDeviceAuthStore((s) => s.setStatus)
  const opened = useRef<NonNullable<typeof session> | null>(null)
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
    if (!isLoaded || (isSignedIn && !session)) return
    if (session) opened.current = session
    const action = profileSessionAction(opened.current, session, finishing.current, Date.now())
    if (action === 'leave') leave()
    if (action === 'revoke') {
      finishing.current = true
      void finishSignOut()
    }
  }, [finishSignOut, isLoaded, isSignedIn, session, leave])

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

  if (!isLoaded || !session) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={theme.neutral.textMuted} />
      </View>
    )
  }

  return (
    <View style={styles.container}>
      <UserProfileView isDismissible={false} style={styles.profile} />
      <IconButton
        icon={XIcon}
        onPress={leave}
        accessibilityLabel="Close"
        style={[styles.close, { top: insets.top + 4 }]}
      />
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
  close: {
    position: 'absolute',
    right: 16,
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
