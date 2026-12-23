import { router, useLocalSearchParams } from 'expo-router'
import { StyleSheet } from 'react-native'

import { PageScrollView } from '@/components/base/PageScrollView'
import { theme } from '@/constants/theme'
import { FriendRides } from '@/modules/ride-together/components/FriendRides'
import { OwnRiderDeviceStatus } from '@/modules/ride-together/components/OwnRiderDeviceStatus'
import { RiderLiveRide } from '@/modules/ride-together/components/RiderLiveRide'
import { useRideTogetherStore } from '@/modules/ride-together/store/rideTogetherStore'
import { RiderProfileCard } from '@/modules/profile/components/RiderProfileCard'
import { useRiderProfileStore } from '@/modules/profile/store/riderProfileStore'
import { useFriendsStore } from '@/modules/profile/store/friendsStore'
import { routes } from '@/navigation/routes'

export function RiderProfilePage() {
  const { accountId } = useLocalSearchParams<{ accountId: string }>()
  const rosterRider = useRideTogetherStore((s) => s.rosterRows.find((row) => row.id === accountId))
  const recentRider = useRideTogetherStore((s) =>
    s.recentRiders.find((rider) => rider.accountId === accountId),
  )
  const ownProfile = useRiderProfileStore((s) =>
    s.profile?.accountId === accountId ? s.profile : null,
  )
  const friend = useFriendsStore((s) => s.lists.friends.find((row) => row.accountId === accountId))

  const livePresence =
    rosterRider?.presence && !rosterRider.stale && !rosterRider.away ? rosterRider.presence : null

  function showMap() {
    router.dismissTo(routes.home)
  }

  return (
    <PageScrollView
      testID="social-rider-profile"
      style={styles.page}
      contentContainerStyle={styles.content}
    >
      <RiderProfileCard
        key={accountId}
        accountId={accountId}
        seen={
          ownProfile ??
          friend ??
          recentRider ??
          (rosterRider ? { nick: rosterRider.name, nationality: null } : null)
        }
        afterStats={friend || ownProfile ? <FriendRides accountId={accountId} /> : null}
      >
        {ownProfile ? (
          <OwnRiderDeviceStatus />
        ) : livePresence ? (
          <RiderLiveRide
            readings={livePresence}
            onShowOnMap={() => {
              useRideTogetherStore.getState().focusRider(accountId)
              showMap()
            }}
          />
        ) : null}
      </RiderProfileCard>
    </PageScrollView>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: theme.neutral.bg },
  content: { padding: 16, paddingBottom: 32 },
})
