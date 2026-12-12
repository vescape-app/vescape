import { StyleSheet, View } from 'react-native'
import { PathIcon } from 'phosphor-react-native'

import { Button } from '@/components/base/Button'
import { Text } from '@/components/base/Text'
import { useResolvedSecondaryWidgetSurface } from '@/components/widgets/widgetSurface'
import { theme } from '@/constants/theme'

interface RidesSyncBannerProps {
  enabling: boolean
  error?: string | null
  onEnable: () => void
  onDismiss: () => void
}

export function RidesSyncBanner({ enabling, error, onEnable, onDismiss }: RidesSyncBannerProps) {
  const surface = useResolvedSecondaryWidgetSurface()
  return (
    <View testID="rides-sync-banner" style={[styles.container, surface]}>
      <View style={styles.header}>
        <PathIcon size={20} color={theme.settingsIcon.sync} weight="duotone" />
        <Text style={styles.title}>Sync your rides & favorites?</Text>
      </View>
      <Text style={styles.message}>
        Ride routes and locations are uploaded only if you turn this on. Syncing also keeps an
        automatic backup of your ride history in your Vescape account.
      </Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <View style={styles.actions}>
        <Button
          label="Enable"
          size="sm"
          loading={enabling}
          disabled={enabling}
          onPress={onEnable}
          testID="rides-sync-banner-enable"
          style={styles.action}
        />
        <Button
          label="Not now"
          size="sm"
          variant="secondary"
          disabled={enabling}
          onPress={onDismiss}
          testID="rides-sync-banner-dismiss"
          style={styles.action}
        />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    gap: 10,
    padding: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  title: {
    flex: 1,
    color: theme.neutral.textPrimary,
    fontSize: 15,
    fontWeight: '700',
  },
  message: {
    color: theme.neutral.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  error: {
    color: theme.status.error.text,
    fontSize: 12,
  },
  actions: {
    flexDirection: 'row',
    gap: 8,
  },
  action: {
    flex: 1,
  },
})
