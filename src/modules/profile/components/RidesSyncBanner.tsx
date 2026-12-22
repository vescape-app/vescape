import { CloudArrowUpIcon } from 'phosphor-react-native'

import { ActionCard } from '@/components/base/ActionCard'
import { theme } from '@/constants/theme'

interface RidesSyncBannerProps {
  enabling: boolean
  error?: string | null
  onEnable: () => void
  onDismiss: () => void
}

export function RidesSyncBanner({ enabling, error, onEnable, onDismiss }: RidesSyncBannerProps) {
  return (
    <ActionCard
      testID="rides-sync-banner"
      icon={CloudArrowUpIcon}
      accent={theme.settingsIcon.sync}
      title="Never lose a ride or place"
      message="Back up your rides, favorites and places automatically and pick them up on any device."
      action={{
        label: 'Turn on sync',
        onPress: onEnable,
        loading: enabling,
        testID: 'rides-sync-banner-enable',
      }}
      note="Your rides and places stay on this phone until you turn this on."
      error={error}
      onDismiss={onDismiss}
      dismissLabel="Not now"
      dismissTestID="rides-sync-banner-dismiss"
    />
  )
}
