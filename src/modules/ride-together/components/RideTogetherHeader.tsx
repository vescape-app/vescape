import { StyleSheet, View } from 'react-native'
import { BroadcastIcon, UsersIcon, UsersThreeIcon } from 'phosphor-react-native'
import type { PublicRideStatus, PublicRideVisibility } from 'vescape-core'

import { Text } from '@/components/base/Text'
import { PillSelector, PillSelectorItem } from '@/components/controls/PillSelector'
import { theme } from '@/constants/theme'

export function RideTogetherHeader({
  visibility,
  sharingColor,
  textColor,
  showVisibilitySwitch,
  disabled,
  onVisibilityChange,
}: {
  visibility: PublicRideVisibility
  sharingColor: string
  textColor: string
  showVisibilitySwitch: boolean
  disabled: boolean
  onVisibilityChange: (visibility: PublicRideVisibility) => void
}) {
  return (
    <View style={styles.header}>
      <View style={styles.heading}>
        <BroadcastIcon size={22} color={sharingColor} />
        <Text style={[styles.title, { color: textColor }]} numberOfLines={1}>
          Ride together
        </Text>
      </View>
      {showVisibilitySwitch ? (
        <View
          pointerEvents={disabled ? 'none' : 'auto'}
          accessibilityElementsHidden={disabled}
          importantForAccessibility={disabled ? 'no-hide-descendants' : 'auto'}
          style={disabled ? styles.disabled : undefined}
        >
          <PillSelector activeId={visibility} contained fitContent variant="lightTabs">
            <PillSelectorItem
              id="everyone"
              label="Everyone"
              icon={UsersThreeIcon}
              activeWidth={112}
              inactiveWidth={38}
              color={theme.palette.rideTogether}
              testID="ride-together-visibility-everyone"
              onPress={() => onVisibilityChange('everyone')}
            />
            <PillSelectorItem
              id="friends"
              label="Friends"
              icon={UsersIcon}
              activeWidth={102}
              inactiveWidth={38}
              color={theme.palette.blue}
              testID="ride-together-visibility-friends"
              onPress={() => onVisibilityChange('friends')}
            />
          </PillSelector>
        </View>
      ) : null}
    </View>
  )
}

export function RideTogetherLiveBadge({
  dotColor,
  textColor,
  left,
  top,
  width,
}: {
  dotColor: string
  textColor: string
  left: number
  top: number
  width: number
}) {
  return (
    <View pointerEvents="none" style={[styles.live, { left, top, width }]}>
      <View style={[styles.liveDot, { backgroundColor: dotColor }]} />
      <Text style={[styles.status, { color: textColor }]}>LIVE</Text>
    </View>
  )
}

export function RideTogetherAudienceCopy({
  activation,
  live,
  visibility,
  textColor,
  highlightColor,
}: {
  activation: PublicRideStatus['activation']
  live: boolean
  visibility: PublicRideVisibility
  textColor: string
  highlightColor: string
}) {
  const verb =
    activation === 'off'
      ? 'Enable to share location with '
      : live
        ? 'Sharing location with '
        : 'Will share location with '

  return (
    <Text style={[styles.audienceCopy, { color: textColor }]}>
      {verb}
      <Text style={[styles.audienceHighlight, { color: highlightColor }]}>
        {visibility === 'friends' ? 'friends only' : 'everyone nearby'}
      </Text>
      {visibility === 'everyone' ? ' & friends' : null}
    </Text>
  )
}

const styles = StyleSheet.create({
  disabled: { opacity: 0.5 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 8,
    zIndex: 1,
  },
  heading: { flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0, gap: 8 },
  title: { fontSize: 17, fontWeight: '700' },
  live: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  liveDot: { width: 6, height: 6, borderRadius: 3 },
  status: { fontSize: 10, fontWeight: '700', letterSpacing: 0.8 },
  audienceCopy: {
    fontSize: 12,
    lineHeight: 16,
    textAlign: 'center',
    paddingHorizontal: 8,
    marginBottom: 4,
  },
  audienceHighlight: { fontSize: 12, fontWeight: '600' },
})
