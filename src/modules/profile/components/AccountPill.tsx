import { useUser } from '@clerk/expo'
import { Image } from 'expo-image'
import { useRouter } from 'expo-router'
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import { WarningCircleIcon, CaretRightIcon, UserCircleIcon } from 'phosphor-react-native'

import { Text } from '@/components/base/Text'
import { useAccentColor } from '@/components/controls/accent'
import { SurfaceProvider, useSurfaceColors } from '@/components/controls/surface'
import { theme, type ThemeColor } from '@/constants/theme'
import { useColoredAction } from '@/hooks/useTheme'
import { useDeviceAccountReady } from '@/modules/profile/hooks/useDeviceAccountReady'
import { accountScreenView } from '@/modules/profile/lib/accountScreen'
import { useDeviceAuthStore } from '@/modules/profile/store/deviceAuthStore'
import { useRiderProfileStore } from '@/modules/profile/store/riderProfileStore'
import { routes } from '@/navigation/routes'

interface AccountPillProps {
  signInSize?: 'lg'
  onNavigate?: () => void
}

export function AccountPill({ onNavigate, signInSize }: AccountPillProps) {
  const router = useRouter()
  const { isLoaded, isSignedIn, user } = useUser()
  const deviceAuthStatus = useDeviceAuthStore((s) => s.status)
  const nick = useRiderProfileStore((s) => s.profile?.nick ?? null)
  const surface = useSurfaceColors('control')

  const navigate = (route: typeof routes.signIn | typeof routes.account) => {
    onNavigate?.()
    router.push(route)
  }

  const view = accountScreenView({
    clerkLoaded: isLoaded,
    clerkSignedIn: isLoaded && isSignedIn,
    deviceLinked: useDeviceAccountReady(),
  })

  if (view === 'loading') {
    return (
      <View style={styles.pill}>
        <ActivityIndicator size="small" color={theme.settingsIcon.account} />
        <Text style={[styles.label, { color: surface.text }]}>Checking account…</Text>
      </View>
    )
  }

  if (view === 'signed-out') {
    return <AccountSignInPill size={signInSize} onPress={() => navigate(routes.signIn)} />
  }

  if (deviceAuthStatus === 'failed') {
    return (
      <Pill tone={theme.status.error.color} onPress={() => navigate(routes.account)}>
        <WarningCircleIcon size={18} color={theme.status.error.text} weight="bold" />
        <Text style={[styles.label, { color: theme.status.error.text }]}>
          Account not connected
        </Text>
      </Pill>
    )
  }

  const name = nick ?? user?.fullName ?? user?.primaryEmailAddress?.emailAddress ?? 'Vescape rider'

  return (
    <Pill onPress={() => navigate(routes.account)}>
      {user?.imageUrl ? (
        <Image source={user.imageUrl} style={styles.avatar} contentFit="cover" />
      ) : (
        <UserCircleIcon size={18} color={theme.settingsIcon.account} weight="duotone" />
      )}
      <Text style={[styles.label, { color: surface.text }]} numberOfLines={1}>
        {name}
      </Text>
      {deviceAuthStatus === 'provisioning' ? (
        <ActivityIndicator size="small" color={theme.settingsIcon.account} />
      ) : (
        <CaretRightIcon size={13} color={surface.textMuted} weight="bold" />
      )}
    </Pill>
  )
}

export function AccountSignInPill({
  size = 'sm',
  onPress,
}: {
  size?: 'sm' | 'lg'
  onPress: () => void
}) {
  const surface = useSurfaceColors('control')
  const accent = theme.palette.rideTogether.color
  const backgroundColor = useColoredAction(accent)
  const foreground = useAccentColor('mint', 'text', 'control')
  const iconForeground = useAccentColor('mint', 'icon', 'control')
  const large = size === 'lg'

  return (
    <Pill
      onPress={onPress}
      style={
        large ? [styles.largePill, { backgroundColor, borderColor: iconForeground }] : undefined
      }
    >
      <UserCircleIcon
        size={large ? 22 : 18}
        color={large ? iconForeground : theme.settingsIcon.account}
        weight="duotone"
      />
      <Text
        style={[
          styles.label,
          { color: surface.text },
          large && { fontSize: 16, color: foreground },
        ]}
        numberOfLines={1}
      >
        Sign in
      </Text>
      <CaretRightIcon
        size={large ? 16 : 13}
        color={large ? iconForeground : surface.textMuted}
        weight="bold"
      />
    </Pill>
  )
}

function Pill({
  tone,
  style,
  onPress,
  children,
}: {
  tone?: ThemeColor
  style?: StyleProp<ViewStyle>
  onPress: () => void
  children: React.ReactNode
}) {
  return (
    <Pressable
      style={({ pressed }) => [
        styles.pill,
        tone ? { borderColor: tone, backgroundColor: theme.status.error.bg } : null,
        style,
        pressed && { opacity: theme.interaction.pressedOpacity },
      ]}
      onPress={onPress}
      accessibilityRole="button"
      testID="account-pill"
    >
      <SurfaceProvider surface="control">{children}</SurfaceProvider>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  pill: {
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    maxWidth: '100%',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.control.border,
    backgroundColor: theme.control.background,
  },
  largePill: { minHeight: 48 },
  avatar: {
    width: 22,
    height: 22,
    borderRadius: 11,
  },
  label: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: '700',
  },
})
