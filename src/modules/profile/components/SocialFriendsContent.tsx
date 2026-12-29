import { useEffect, useState, type ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { MagnifyingGlassIcon, UserPlusIcon, UsersIcon, WifiSlashIcon } from 'phosphor-react-native'
import { searchRiders, type Friend, type RiderProfile } from 'vescape-core'

import { Button } from '@/components/base/Button'
import { InlineError } from '@/components/base/InlineError'
import { SkeletonLine, SkeletonPulse } from '@/components/base/Skeleton'
import { Placeholder } from '@/components/base/Placeholder'
import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import { useMinuteNow } from '@/hooks/useMinuteNow'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { FriendAction } from '@/modules/profile/components/FriendAction'
import { FriendRow } from '@/modules/profile/components/FriendRow'
import {
  friendStatus,
  friendsErrorMessage,
  riderSearchPrefix,
  sortFriends,
} from '@/modules/profile/lib/friends'
import { useFriendsStore } from '@/modules/profile/store/friendsStore'

const SEARCH_DEBOUNCE_MS = 400

type OpenRider = (accountId: string) => void

export function SocialFriendsSignIn({ search }: { search: boolean }) {
  return (
    <Placeholder
      compact
      icon={search ? MagnifyingGlassIcon : UsersIcon}
      title={search ? 'Find riders' : 'Friends'}
      description={search ? 'Sign in to search for riders.' : 'Sign in to see your friends.'}
    />
  )
}

export function SocialRiderSearchResults({
  query,
  onOpenRider,
}: {
  query: string
  onOpenRider: OpenRider
}) {
  const prefix = riderSearchPrefix(query)
  const error = useFriendsStore((s) => s.error)

  return (
    <View style={styles.sections}>
      <InlineError message={error} />
      {prefix ? (
        <SearchResults prefix={prefix} onOpenRider={onOpenRider} />
      ) : query.trim() ? (
        <Text variant="note" tone="secondary">
          Use up to 20 letters, digits or underscores.
        </Text>
      ) : (
        <Placeholder
          compact
          icon={MagnifyingGlassIcon}
          title="Find riders"
          description="Enter a nick to find riders."
        />
      )}
    </View>
  )
}

function SearchResults({ prefix, onOpenRider }: { prefix: string; onOpenRider: OpenRider }) {
  const [answers, setAnswers] = useState<ReadonlyMap<string, RiderProfile[]>>(() => new Map())
  const [last, setLast] = useState<{ prefix: string; riders: RiderProfile[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const cached = answers.get(prefix)

  useEffect(() => {
    if (cached) return
    let live = true
    const timer = setTimeout(() => {
      searchRiders(prefix).then(
        (riders) => {
          if (!live) return
          setAnswers((current) => new Map(current).set(prefix, riders))
          setLast({ prefix, riders })
          setError(null)
        },
        (cause: unknown) => {
          if (live) setError(friendsErrorMessage(cause))
        },
      )
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [prefix, cached])

  const narrowed =
    last && prefix.toLowerCase().startsWith(last.prefix.toLowerCase())
      ? last.riders.filter((rider) => rider.nick.toLowerCase().startsWith(prefix.toLowerCase()))
      : null
  const riders = cached ?? (narrowed?.length ? narrowed : null)

  if (error && !cached) return <InlineError message={error} />
  if (!riders && !cached) return <SearchSkeleton />
  if (!riders?.length)
    return (
      <Placeholder
        compact
        icon={MagnifyingGlassIcon}
        title="No riders found"
        description="Try a different nick."
        style={styles.searchEmpty}
      />
    )
  return (
    <View style={!cached && styles.pending}>
      {riders.map((rider) => (
        <FriendRow
          key={rider.accountId}
          nick={rider.nick}
          nationality={rider.nationality}
          onPress={() => onOpenRider(rider.accountId)}
          trailing={<FriendAction accountId={rider.accountId} nick={rider.nick} />}
        />
      ))}
    </View>
  )
}

const SKELETON_ROW_HEIGHT = 48
const SKELETON_WIDTHS = ['55%', '40%', '48%'] as const

function SearchSkeleton() {
  const neutral = useResolvedNeutralColors()
  return (
    <View accessibilityLabel="Searching riders" testID="rider-search-skeleton">
      {SKELETON_WIDTHS.map((width, index) => (
        <SkeletonPulse key={width} index={index} style={styles.skeletonRow}>
          <View style={[styles.skeletonAvatar, { backgroundColor: neutral.border }]} />
          <View style={styles.skeletonText}>
            <SkeletonLine lineHeight={17} width={width} />
          </View>
        </SkeletonPulse>
      ))}
    </View>
  )
}

export function SocialFriendLists({
  onSearch,
  onOpenRider,
  renderRidingFriend,
}: {
  onSearch: () => void
  renderRidingFriend?: (friend: Friend, divided: boolean) => ReactNode
  onOpenRider: OpenRider
}) {
  const lists = useFriendsStore((s) => s.lists)
  const loaded = useFriendsStore((s) => s.loaded)
  const loading = useFriendsStore((s) => s.loading)
  const loadError = useFriendsStore((s) => s.loadError)
  const load = useFriendsStore((s) => s.load)
  const error = useFriendsStore((s) => s.error)
  const nowMs = useMinuteNow()
  const friends = sortFriends(lists.friends)

  return (
    <View style={styles.sections} testID="friends-card">
      {loadError ? (
        <Placeholder
          compact
          icon={loadError.unreachable ? WifiSlashIcon : UsersIcon}
          title="Couldn’t refresh friends"
          description={loadError.message}
          action={
            <Button
              label="Try again"
              size="sm"
              variant="secondary"
              loading={loading}
              onPress={() => void load()}
            />
          }
        />
      ) : null}
      <InlineError message={error} />
      {lists.incoming.length ? (
        <View>
          <Text variant="caption" tone="secondary" weight="700" style={styles.section}>
            Requests
          </Text>
          {lists.incoming.map((rider) => (
            <FriendRow
              key={rider.accountId}
              nick={rider.nick}
              nationality={rider.nationality}
              onPress={() => onOpenRider(rider.accountId)}
              status="Wants to be friends"
              trailing={<FriendAction accountId={rider.accountId} nick={rider.nick} />}
            />
          ))}
        </View>
      ) : null}
      {friends.length ? (
        <>
          <View testID="friends-list">
            {friends.map(
              (friend, index) =>
                (friend.ridingNow && renderRidingFriend?.(friend, index > 0)) || (
                  <FriendRow
                    key={friend.accountId}
                    nick={friend.nick}
                    status={friendStatus(friend, nowMs)}
                    nationality={null}
                    riding={friend.ridingNow}
                    divided={index > 0}
                    onPress={() => onOpenRider(friend.accountId)}
                  />
                ),
            )}
          </View>
          <Button
            label="Add friend"
            icon={UserPlusIcon}
            size="sm"
            accent={theme.palette.blue.color}
            style={styles.addFriend}
            onPress={onSearch}
          />
        </>
      ) : loaded && !loadError ? (
        <Placeholder
          compact
          icon={UsersIcon}
          title="No friends yet"
          description="Find riders by nick to add them as friends."
          action={
            <Button
              label="Find riders"
              size="sm"
              variant="rideTogether"
              icon={MagnifyingGlassIcon}
              onPress={onSearch}
            />
          }
        />
      ) : !loaded && !loadError ? (
        <Text variant="note" tone="secondary">
          Loading friends…
        </Text>
      ) : null}
      {lists.outgoing.length ? (
        <View>
          <Text variant="caption" tone="secondary" weight="700" style={styles.section}>
            Sent
          </Text>
          {lists.outgoing.map((rider) => (
            <FriendRow
              key={rider.accountId}
              nick={rider.nick}
              nationality={rider.nationality}
              onPress={() => onOpenRider(rider.accountId)}
              trailing={<FriendAction accountId={rider.accountId} nick={rider.nick} />}
            />
          ))}
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  section: {
    textTransform: 'uppercase',
  },
  sections: { gap: theme.space.sm },
  addFriend: { alignSelf: 'flex-end' },
  pending: { opacity: 0.6 },
  searchEmpty: { minHeight: SKELETON_WIDTHS.length * SKELETON_ROW_HEIGHT },
  skeletonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minHeight: SKELETON_ROW_HEIGHT,
  },
  skeletonAvatar: { width: 32, height: 32, borderRadius: theme.radius.pill },
  skeletonText: { flex: 1 },
})
