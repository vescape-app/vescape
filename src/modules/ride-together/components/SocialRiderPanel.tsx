import { useMemo } from 'react'
import { Keyboard, View } from 'react-native'
import type { RecentRider, RiderProfile } from 'vescape-core'
import {
  MagnifyingGlassIcon,
  MapTrifoldIcon,
  CrosshairIcon,
  UsersIcon,
  UsersThreeIcon,
  XIcon,
} from 'phosphor-react-native'

import { Button } from '@/components/base/Button'
import { IconButton } from '@/components/base/IconButton'
import { SearchInput } from '@/components/forms/SearchInput'
import { Placeholder } from '@/components/base/Placeholder'
import { Text } from '@/components/base/Text'
import { UnderlineTabs } from '@/components/controls/UnderlineTabs'
import { useResolvedSecondaryWidgetSurface } from '@/components/widgets/widgetSurface'
import { theme } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import {
  NEARBY_RIDER_LIMIT,
  nearbyRiderRows,
  type RosterRider,
} from '@/modules/ride-together/lib/roster'
import { recentRidersNotLive } from '@/modules/ride-together/lib/recentRiders'
import { useOwnRiderReadings } from '@/modules/ride-together/hooks/useOwnRiderReadings'
import { useRideTogetherStore } from '@/modules/ride-together/store/rideTogetherStore'
import { useFriendsStore } from '@/modules/profile/store/friendsStore'
import { useRiderProfileStore } from '@/modules/profile/store/riderProfileStore'
import { useDeviceAccountReady } from '@/modules/profile/hooks/useDeviceAccountReady'
import {
  SocialFriendLists,
  SocialFriendsSignIn,
  SocialRiderSearchResults,
} from '@/modules/profile/components/SocialFriendsContent'
import { RecentRiders } from './RecentRiders'
import { RosterList } from './RideTogetherRoster'

export const INITIAL_SOCIAL_VIEW = { tab: 'nearby', searchOpen: false, query: '' } as const

export interface SocialView {
  tab: 'nearby' | 'friends'
  searchOpen: boolean
  query: string
}

export interface SocialRiderPanelProps {
  view: SocialView
  onViewChange: (view: SocialView) => void
  onOpenProfile: (accountId: string) => void
  onNavigate?: () => void
}

export function SocialRiderPanel({
  view,
  onViewChange,
  onOpenProfile,
  onNavigate,
}: SocialRiderPanelProps) {
  const styles = useStyles()
  const { tab, searchOpen, query } = view
  const signedIn = useDeviceAccountReady()
  const rows = useRideTogetherStore((s) => s.rosterRows)
  const ownLocation = useRideTogetherStore((s) => s.ownLocation)
  const nearbyRows = useMemo(() => nearbyRiderRows(rows, ownLocation), [ownLocation, rows])
  const recent = useRideTogetherStore((s) => s.recentRiders)
  const recentRows = useMemo(() => recentRidersNotLive(recent, rows), [recent, rows])
  const live = useRideTogetherStore((s) => s.publicRide.live)
  const profile = useRiderProfileStore((s) => s.profile)
  const ownProfile = signedIn ? profile : null
  const nearbyCount =
    nearbyRows.filter((rider) => rider.presence && !rider.stale && !rider.away).length +
    Number(live)
  const ridingFriendCount = useFriendsStore(
    (s) => s.lists.friends.filter((friend) => friend.ridingNow).length,
  )
  const incomingRequestCount = useFriendsStore((s) => s.lists.incoming.length)
  const friendBadgeCount = incomingRequestCount || ridingFriendCount
  const surface = useResolvedSecondaryWidgetSurface()

  function openRider(accountId: string) {
    Keyboard.dismiss()
    onOpenProfile(accountId)
  }

  function closeSearch() {
    Keyboard.dismiss()
    onViewChange({ ...view, searchOpen: false, query: '' })
  }

  return (
    <View style={[surface, styles.panel]} testID="social-rider-panel">
      <UnderlineTabs<SocialView['tab']>
        bleed={12}
        value={tab}
        onChange={(next) => onViewChange({ ...view, tab: next })}
        style={styles.header}
        tabs={[
          {
            value: 'nearby',
            label: 'Nearby',
            icon: UsersThreeIcon,
            color: theme.palette.rideTogether.color,
            badge:
              nearbyCount > 0 ? (
                <Text variant="micro" tone="green" weight="800">
                  {nearbyCount}
                </Text>
              ) : null,
          },
          {
            value: 'friends',
            label: 'Friends',
            icon: UsersIcon,
            color: theme.palette.blue.color,
            badge: (
              <>
                {signedIn && friendBadgeCount > 0 ? (
                  <Text
                    variant="micro"
                    tone={incomingRequestCount > 0 ? 'blue' : 'green'}
                    weight="800"
                  >
                    {friendBadgeCount}
                  </Text>
                ) : null}
                {signedIn && incomingRequestCount > 0 ? <View style={styles.requestDot} /> : null}
              </>
            ),
          },
        ]}
        overlay={
          searchOpen ? (
            <SearchInput
              autoFocus={signedIn}
              editable={signedIn}
              value={signedIn ? query : ''}
              onChangeText={(text) => onViewChange({ ...view, query: text })}
              placeholder="Find riders by nick"
              testID="rider-search"
            />
          ) : null
        }
        trailing={
          <IconButton
            size="sm"
            icon={searchOpen ? XIcon : MagnifyingGlassIcon}
            accessibilityLabel={searchOpen ? 'Close rider search' : 'Search riders'}
            testID={searchOpen ? 'social-search-close' : 'social-search-tab'}
            onPress={searchOpen ? closeSearch : () => onViewChange({ ...view, searchOpen: true })}
          />
        }
      />
      {!searchOpen && tab === 'nearby' ? (
        <NearbyRiders
          rows={nearbyRows}
          recent={recentRows}
          ownLocation={ownLocation}
          live={live}
          ownProfile={ownProfile}
          onOpenRider={openRider}
          onShowOnMap={onNavigate}
        />
      ) : !signedIn ? (
        <SocialFriendsSignIn search={searchOpen} />
      ) : searchOpen ? (
        <SocialRiderSearchResults query={query} onOpenRider={openRider} />
      ) : (
        <SocialFriendLists
          onSearch={() => onViewChange({ ...view, searchOpen: true })}
          onOpenRider={openRider}
          renderRidingFriend={(friend, divided) => {
            const row = rows.find(
              (rider) => rider.id === friend.accountId && !rider.stale && rider.presence,
            )
            return row ? (
              <RosterList
                key={row.id}
                rows={[row]}
                ownLocation={ownLocation}
                compact
                divided={divided}
                onOpenRider={() => openRider(row.id)}
              />
            ) : null
          }}
        />
      )}
    </View>
  )
}

function NearbyRiders({
  rows,
  recent,
  ownLocation,
  live,
  ownProfile,
  onOpenRider,
  onShowOnMap,
}: {
  rows: RosterRider[]
  recent: RecentRider[]
  ownLocation: { lat: number; lng: number } | null
  live: boolean
  ownProfile: RiderProfile | null
  onOpenRider: (accountId: string) => void
  onShowOnMap?: () => void
}) {
  const styles = useStyles()
  const selfReadings = useOwnRiderReadings(live)
  const firstOnMap = rows.find((row) => row.presence)
  const self: RosterRider = {
    id: 'nearby:self',
    name: ownProfile?.nick ?? 'Rider',
    presence: null,
    trail: null,
    stale: false,
    away: false,
    lastSeen: 0,
    isSelf: true,
  }
  const visibleRows = live ? [self, ...rows] : rows

  return (
    <View style={styles.nearby} testID="nearby-riders">
      {visibleRows.length ? (
        <RosterList
          rows={visibleRows}
          ownLocation={ownLocation}
          compact
          onOpenRider={(rider) => {
            const accountId = rider.isSelf ? ownProfile?.accountId : rider.id
            if (accountId) onOpenRider(accountId)
          }}
          selfCanOpen={ownProfile !== null}
          selfReadings={selfReadings}
        />
      ) : (
        <Placeholder
          compact
          icon={CrosshairIcon}
          title="No riders nearby"
          description="Riders sharing their location will show up here."
        />
      )}
      {rows.length >= NEARBY_RIDER_LIMIT ? (
        <Text variant="note" tone="secondary">
          Showing the nearest {NEARBY_RIDER_LIMIT}.
        </Text>
      ) : null}
      {firstOnMap && onShowOnMap ? (
        <Button
          label="Show on map"
          icon={MapTrifoldIcon}
          variant="rideTogether"
          size="sm"
          style={styles.map}
          onPress={() => {
            useRideTogetherStore.getState().focusRider(firstOnMap.id)
            onShowOnMap()
          }}
        />
      ) : null}
      {recent.length ? <RecentRiders riders={recent} onOpenRider={onOpenRider} /> : null}
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
  panel: { padding: 12, gap: 6 },
  header: { marginBottom: 6 },
  nearby: { gap: 8 },
  requestDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: t.palette.blue.color },
  map: { alignSelf: 'flex-end' },
}))
