import { StyleSheet, View } from 'react-native'
import type { RecentRider } from 'vescape-core'

import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import { useMinuteNow } from '@/hooks/useMinuteNow'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { FriendRow } from '@/modules/profile/components/FriendRow'
import { recentRiderStatus } from '@/modules/ride-together/lib/recentRiders'

export function RecentRiders({
  riders,
  onOpenRider,
}: {
  riders: RecentRider[]
  onOpenRider: (accountId: string) => void
}) {
  const nowMs = useMinuteNow()
  const { distanceUnit } = useUserPreferences()
  return (
    <View testID="recent-riders">
      <Text style={styles.section}>Recently nearby</Text>
      {riders.map((rider, index) => (
        <FriendRow
          key={rider.accountId}
          nick={rider.nick}
          nationality={rider.nationality}
          status={recentRiderStatus(rider, nowMs, distanceUnit)}
          divided={index > 0}
          onPress={() => onOpenRider(rider.accountId)}
          testID={`recent-rider-${rider.accountId}`}
        />
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  section: {
    color: theme.neutral.textSecondary,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
})
