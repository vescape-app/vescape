import { useUser } from '@clerk/expo'
import { Image } from 'expo-image'
import { useRouter } from 'expo-router'
import { ActivityIndicator, View, type StyleProp, type ViewStyle } from 'react-native'
import { WarningCircleIcon, CaretRightIcon, UserCircleIcon } from 'phosphor-react-native'

import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { useAccentColor } from '@/components/controls/accent'
import { SurfaceProvider, useSurfaceColors } from '@/components/controls/surface'
import { theme, type ThemeColor } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'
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
  const styles = useStyles()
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
        <Text variant="detail" weight="700" style={[styles.label, { color: surface.text }]}>
          Checking account…
        </Text>
      </View>
    )
  }

  if (view === 'signed-out') {
    return <AccountSignInPill size={signInSize} onPress={() => navigate(routes.signIn)} />
  }

  if (deviceAuthStatus === 'failed') {
    return (
      <Pill tone={theme.status.error.color} onPress={() => navigate(routes.account)}>
        <WarningCircleIcon size={theme.iconSize.lg} color={theme.status.error.text} weight="bold" />
        <Text
          variant="detail"
          weight="700"
          style={[styles.label, { color: theme.status.error.text }]}
        >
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
        <UserCircleIcon
          size={theme.iconSize.lg}
          color={theme.settingsIcon.account}
          weight="duotone"
        />
      )}
      <Text variant="detail" weight="700" style={styles.label} numberOfLines={1}>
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
  const styles = useStyles()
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
        variant={large ? 'heading' : 'detail'}
        weight="700"
        style={[styles.label, large && { color: foreground }]}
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
  const styles = useStyles()
  return (
    <Touchable
      style={[
        styles.pill,
        tone ? { borderColor: tone, backgroundColor: theme.status.error.bg } : null,
        style,
      ]}
      onPress={onPress}
      testID="account-pill"
    >
      <SurfaceProvider surface="control">{children}</SurfaceProvider>
    </Touchable>
  )
}

const useStyles = createThemedStyles((t) => ({
  pill: {
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.sm,
    maxWidth: '100%',
    paddingHorizontal: 14,
    paddingVertical: theme.space.sm,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: t.control.border,
    backgroundColor: t.control.background,
  },
  largePill: { minHeight: 48 },
  avatar: {
    width: 22,
    height: 22,
    borderRadius: theme.radius.pill,
  },
  label: {
    flexShrink: 1,
  },
}))
