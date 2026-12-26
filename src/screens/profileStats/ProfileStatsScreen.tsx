import { Page } from '@/components/base/Page'
import { FriendRides } from '@/modules/ride-together/components/FriendRides'
import { RideStatsSection } from '@/modules/profile/screens/RideStatsSection'
import { useRiderProfileStore } from '@/modules/profile/store/riderProfileStore'
import { openRecordRide } from '@/screens/profileStats/openRecordRide'

export function ProfileStatsScreen() {
  const ownAccountId = useRiderProfileStore((s) => s.profile?.accountId ?? null)

  return (
    <Page padding="lg">
      <RideStatsSection onOpenRecordRide={openRecordRide} />
      {ownAccountId ? <FriendRides accountId={ownAccountId} /> : null}
    </Page>
  )
}
