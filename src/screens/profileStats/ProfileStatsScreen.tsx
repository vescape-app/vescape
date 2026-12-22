import { StyleSheet } from 'react-native'

import { PageScrollView } from '@/components/base/PageScrollView'
import { theme } from '@/constants/theme'
import { FriendRides } from '@/modules/ride-together/components/FriendRides'
import { RideStatsSection } from '@/modules/profile/screens/RideStatsSection'
import { useRiderProfileStore } from '@/modules/profile/store/riderProfileStore'
import { openRecordRide } from '@/screens/profileStats/openRecordRide'

export function ProfileStatsScreen() {
  const ownAccountId = useRiderProfileStore((s) => s.profile?.accountId ?? null)

  return (
    <PageScrollView style={styles.container} contentContainerStyle={styles.content}>
      <RideStatsSection onOpenRecordRide={openRecordRide} />
      {ownAccountId ? <FriendRides accountId={ownAccountId} /> : null}
    </PageScrollView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.neutral.bg,
  },
  content: {
    padding: 16,
    paddingBottom: 32,
    gap: 12,
  },
})
