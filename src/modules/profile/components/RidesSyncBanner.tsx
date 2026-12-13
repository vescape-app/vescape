import { StyleSheet, View } from 'react-native'
import { CloudArrowUpIcon, XIcon } from 'phosphor-react-native'

import { Button } from '@/components/base/Button'
import { IconButton } from '@/components/base/IconButton'
import { Text } from '@/components/base/Text'
import { useResolvedSecondaryWidgetSurface } from '@/components/widgets/widgetSurface'
import { theme } from '@/constants/theme'
import { useResolvedColor } from '@/hooks/useTheme'

interface RidesSyncBannerProps {
  enabling: boolean
  error?: string | null
  onEnable: () => void
  onDismiss: () => void
}

export function RidesSyncBanner({ enabling, error, onEnable, onDismiss }: RidesSyncBannerProps) {
  const surface = useResolvedSecondaryWidgetSurface()
  const accent = useResolvedColor(theme.settingsIcon.sync)
  return (
    <View
      testID="rides-sync-banner"
      style={[styles.card, surface, { borderColor: theme.alpha(accent, 0.4) }]}
    >
      <View
        pointerEvents="none"
        style={[styles.wash, { backgroundColor: theme.alpha(accent, 0.1) }]}
      />
      <View style={styles.header}>
        <View style={[styles.badge, { borderColor: theme.alpha(accent, 0.4) }]}>
          <CloudArrowUpIcon size={22} color={accent} weight="duotone" />
        </View>
        <View style={styles.copy}>
          <Text style={styles.title}>Never lose a ride</Text>
          <Text style={styles.message}>
            Back up your rides, routes and favorites automatically and pick them up on any device.
          </Text>
        </View>
        <IconButton
          icon={XIcon}
          variant="ghost"
          iconColor={theme.neutral.textMuted}
          disabled={enabling}
          onPress={onDismiss}
          testID="rides-sync-banner-dismiss"
          accessibilityLabel="Not now"
          style={styles.dismiss}
        />
      </View>
      <Button
        label="Turn on sync"
        variant="accent"
        loading={enabling}
        disabled={enabling}
        onPress={onEnable}
        testID="rides-sync-banner-enable"
      />
      {error ? (
        <Text style={styles.error}>{error}</Text>
      ) : (
        <Text style={styles.note}>Ride locations leave your phone only once you turn this on.</Text>
      )}
    </View>
  )
}

const BADGE = 44

const styles = StyleSheet.create({
  card: {
    gap: 14,
    paddingTop: 16,
    paddingBottom: 14,
    paddingHorizontal: 16,
    overflow: 'hidden',
  },
  wash: {
    ...StyleSheet.absoluteFill,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 14,
  },
  badge: {
    width: BADGE,
    height: BADGE,
    borderRadius: BADGE / 2,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
    paddingTop: 2,
  },
  title: {
    color: theme.neutral.textPrimary,
    fontSize: 16,
    fontWeight: '700',
  },
  message: {
    color: theme.neutral.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  dismiss: {
    marginTop: -8,
    marginRight: -10,
  },
  note: {
    color: theme.neutral.textMuted,
    fontSize: 12,
    textAlign: 'center',
  },
  error: {
    color: theme.status.error.text,
    fontSize: 12,
    textAlign: 'center',
  },
})
