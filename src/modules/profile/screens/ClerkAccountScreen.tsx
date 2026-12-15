import { useAuth, useUser } from '@clerk/expo'
import { useNetworkState } from 'expo-network'
import { useIsFocused, useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, View } from 'react-native'
import { LockKeyIcon, UserCircleIcon, WifiSlashIcon } from 'phosphor-react-native'
import { ConfirmModal } from '@/components/modals/ConfirmModal'

import { Button } from '@/components/base/Button'
import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import { RiderNickForm } from '@/modules/profile/components/RiderNickForm'
import { useAccountLinkCheck } from '@/modules/profile/hooks/useAccountLinkCheck'
import { useDeviceAccountId } from '@/modules/profile/hooks/useDeviceAccountReady'
import { accountScreenView } from '@/modules/profile/lib/accountScreen'
import { useDeviceAuthStore } from '@/modules/profile/store/deviceAuthStore'
import { useRiderProfileStore } from '@/modules/profile/store/riderProfileStore'
import { routes } from '@/navigation/routes'

export function ClerkAccountScreen() {
  const router = useRouter()
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false })
  const { user } = useUser()
  const networkState = useNetworkState()
  const [error, setError] = useState<string | null>(null)
  const focused = useIsFocused()
  const [confirmLogin, setConfirmLogin] = useState(false)
  const [openAfterLogin, setOpenAfterLogin] = useState(false)
  const deviceAuthStatus = useDeviceAuthStore((s) => s.status)
  const deviceAuthError = useDeviceAuthStore((s) => s.error)
  const retryDeviceAuth = useDeviceAuthStore((s) => s.retry)
  const profileLoaded = useRiderProfileStore((s) => s.loaded)
  const hasNick = useRiderProfileStore((s) => s.profile != null)
  const profileError = useRiderProfileStore((s) => s.error)

  const linkedAccountId = useDeviceAccountId()
  const checkLink = useAccountLinkCheck()
  const clerkSignedIn = isLoaded && isSignedIn
  const view = accountScreenView({
    clerkLoaded: isLoaded,
    clerkSignedIn,
    deviceLinked: linkedAccountId !== null,
  })

  useEffect(() => {
    if (!openAfterLogin || !focused || !clerkSignedIn) return
    let cancelled = false
    const resume = async () => {
      const link = linkedAccountId === null ? 'same' : await checkLink(linkedAccountId)
      if (cancelled) return
      setOpenAfterLogin(false)
      if (link !== 'different') router.push(routes.accountLogin)
    }
    resume().catch(() => {
      if (cancelled) return
      setOpenAfterLogin(false)
      setError('Could not check your account. Check your connection and try again.')
    })
    return () => {
      cancelled = true
    }
  }, [checkLink, clerkSignedIn, focused, linkedAccountId, openAfterLogin, router])

  if (view === 'loading') {
    return (
      <View style={styles.container}>
        <ActivityIndicator color={theme.neutral.textMuted} />
      </View>
    )
  }

  if (view === 'signed-out') {
    return (
      <View style={styles.container}>
        <UserCircleIcon size={48} color={theme.neutral.textMuted} weight="duotone" />
        <Text style={styles.title}>You’re signed out</Text>
        <Text style={styles.message}>Sign in to ride public and see your friends.</Text>
        <View style={styles.actions}>
          <Button label="Sign in" variant="primary" onPress={() => router.push(routes.signIn)} />
        </View>
      </View>
    )
  }

  const offline = networkState.isInternetReachable === false

  return (
    <View style={styles.container}>
      {offline ? (
        <WifiSlashIcon size={40} color={theme.neutral.textMuted} weight="duotone" />
      ) : (
        <UserCircleIcon size={48} color={theme.neutral.textMuted} weight="duotone" />
      )}
      <Text style={styles.title}>{user?.fullName ?? 'Vescape account'}</Text>
      <Text style={styles.detail}>
        {clerkSignedIn
          ? (user?.primaryEmailAddress?.emailAddress ?? 'Signed in')
          : 'Linked on this phone'}
      </Text>
      {profileLoaded ? (
        <RiderNickForm title={hasNick ? 'Your nick' : 'Pick a nick to ride under'} />
      ) : profileError ? (
        <Text style={styles.error}>{profileError}</Text>
      ) : null}
      {offline && (
        <Text style={styles.message}>
          You need internet to change your login, sign out, or delete your account.
        </Text>
      )}
      {deviceAuthStatus === 'failed' && (
        <>
          <Text style={styles.error}>
            Account not connected on this phone{deviceAuthError ? `: ${deviceAuthError}` : '.'}
          </Text>
          <Button label="Retry connection" variant="secondary" onPress={retryDeviceAuth} />
        </>
      )}
      {error && <Text style={styles.error}>{error}</Text>}
      <View style={styles.actions}>
        <Button
          label="Login & security"
          variant="secondary"
          icon={LockKeyIcon}
          disabled={offline || !isLoaded}
          onPress={() => {
            setError(null)
            if (clerkSignedIn) router.push(routes.accountLogin)
            else setConfirmLogin(true)
          }}
        />
      </View>
      <ConfirmModal
        visible={confirmLogin}
        title="Confirm it’s you"
        message="Your login has expired. Log in again to make changes to your account."
        confirmLabel="Log in"
        onConfirm={() => {
          setOpenAfterLogin(true)
          setConfirmLogin(false)
          router.push(routes.signIn)
        }}
        onCancel={() => setConfirmLogin(false)}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 32,
    backgroundColor: theme.neutral.bg,
  },
  title: {
    color: theme.neutral.textPrimary,
    fontSize: 18,
    fontWeight: '700',
  },
  detail: {
    color: theme.neutral.textSecondary,
    fontSize: 13,
  },
  message: {
    color: theme.neutral.textSecondary,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  error: {
    color: theme.status.error.text,
    fontSize: 13,
    textAlign: 'center',
  },
  actions: {
    alignItems: 'center',
    gap: 28,
    marginTop: 12,
  },
})
