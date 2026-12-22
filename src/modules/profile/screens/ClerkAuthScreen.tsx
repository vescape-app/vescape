import { useSession } from '@clerk/expo'
import { AuthView } from '@clerk/expo/native'
import { useRouter } from 'expo-router'
import { XIcon } from 'phosphor-react-native'
import { useCallback, useEffect, useRef } from 'react'
import { Platform, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { IconButton } from '@/components/base/IconButton'
import { theme } from '@/constants/theme'
import { routes } from '@/navigation/routes'

export function ClerkAuthScreen() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const { session } = useSession()
  const didLeaveAuth = useRef(false)

  const leaveAuth = useCallback(() => {
    if (didLeaveAuth.current) return
    didLeaveAuth.current = true

    if (router.canGoBack()) router.back()
    else router.replace(routes.profileStats)
  }, [router])

  useEffect(() => {
    if (session?.status === 'active') leaveAuth()
  }, [leaveAuth, session?.status])

  return (
    <View style={styles.container}>
      <AuthView mode="signInOrUp" isDismissible={false} onDismiss={leaveAuth} />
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
    backgroundColor: theme.neutral.bg,
  },
  close: {
    position: 'absolute',
    right: 16,
  },
})
