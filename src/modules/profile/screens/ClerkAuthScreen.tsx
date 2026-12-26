import { useSession } from '@clerk/expo'
import { AuthView } from '@clerk/expo/native'
import { useNavigation, useRouter } from 'expo-router'
import { XIcon } from 'phosphor-react-native'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/base/Button'
import { IconButton } from '@/components/base/IconButton'
import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { RiderWelcomeSetup } from '@/modules/profile/components/RiderWelcomeSetup'
import { useDeviceAccountId } from '@/modules/profile/hooks/useDeviceAccountReady'
import { resolveAuthFlowStep } from '@/modules/profile/lib/authFlow'
import { useDeviceAuthStore } from '@/modules/profile/store/deviceAuthStore'
import { useRiderProfileStore } from '@/modules/profile/store/riderProfileStore'
import { routes } from '@/navigation/routes'

export function ClerkAuthScreen() {
  const router = useRouter()
  const navigation = useNavigation()
  const insets = useSafeAreaInsets()
  const neutral = useResolvedNeutralColors()
  const { session } = useSession()
  const deviceAuthStatus = useDeviceAuthStore((s) => s.status)
  const deviceAuthError = useDeviceAuthStore((s) => s.error)
  const retryDeviceAuth = useDeviceAuthStore((s) => s.retry)
  const linkedAccountId = useDeviceAccountId()
  const profile = useRiderProfileStore((s) => s.profile)
  const profileLoaded = useRiderProfileStore((s) => s.loaded)
  const profileError = useRiderProfileStore((s) => s.error)
  const loadProfile = useRiderProfileStore((s) => s.load)
  const didLeaveAuth = useRef(false)
  const [retrying, setRetrying] = useState(false)

  const leaveAuth = useCallback(() => {
    if (didLeaveAuth.current) return
    didLeaveAuth.current = true

    if (router.canGoBack()) router.back()
    else router.replace(routes.profileStats)
  }, [router])

  const step = resolveAuthFlowStep({
    sessionActive: session?.status === 'active',
    deviceAuthStatus,
    deviceAuthError,
    linkedAccountId,
    profile,
    profileLoaded,
    profileError,
  })

  useEffect(() => {
    if (step.kind === 'complete') leaveAuth()
  }, [leaveAuth, step.kind])

  useEffect(() => {
    if (Platform.OS === 'ios') return
    navigation.setOptions({ title: step.kind === 'welcome' ? 'Welcome' : 'Sign in' })
  }, [navigation, step.kind])

  const handleRetry = async () => {
    if (step.kind !== 'error' || retrying) return
    setRetrying(true)
    try {
      if (step.source === 'device') retryDeviceAuth()
      else await loadProfile()
    } finally {
      setRetrying(false)
    }
  }

  return (
    <View style={[styles.container, { backgroundColor: neutral.bg }]}>
      {step.kind === 'auth' ? (
        <AuthView mode="signInOrUp" isDismissible={false} onDismiss={leaveAuth} />
      ) : step.kind === 'welcome' ? (
        <RiderWelcomeSetup onComplete={leaveAuth} />
      ) : step.kind === 'error' ? (
        <View style={styles.centered}>
          <Text style={styles.error}>{step.message}</Text>
          <View style={styles.actions}>
            <Button label="Try again" variant="primary" loading={retrying} onPress={handleRetry} />
            <Button label="Skip for now" variant="secondary" onPress={leaveAuth} />
          </View>
        </View>
      ) : (
        <View style={styles.centered}>
          <ActivityIndicator color={neutral.textMuted} />
          <Text style={styles.status}>Signing you in...</Text>
        </View>
      )}
      {Platform.OS === 'ios' ? (
        <IconButton
          icon={XIcon}
          onPress={leaveAuth}
          accessibilityLabel="Close"
          style={[styles.close, { top: insets.top + 4 }]}
        />
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    padding: 32,
  },
  status: {
    color: theme.neutral.textSecondary,
    fontSize: 14,
    fontWeight: '500',
  },
  error: {
    color: theme.status.error.text,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  actions: {
    alignItems: 'center',
    gap: 12,
  },
  close: {
    position: 'absolute',
    right: 16,
  },
})
