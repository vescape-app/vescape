import { StyleSheet } from 'react-native'
import { dismissRideNotice } from 'vescape-core'

import { theme } from '@/constants/theme'
import { useLocationStore } from '@/modules/location/store/locationStore'
import { PinKindBadge } from '@/modules/ride-together/components/PinKindBadge'
import {
  type PinKindInfo,
  riderSignalKindInfo,
} from '@/modules/ride-together/constants/riderSignalKinds'
import { riderSignalNoticeRider } from '@/modules/ride-together/lib/riderSignalNotice'
import { useRideTogetherStore } from '@/modules/ride-together/store/rideTogetherStore'
import {
  RideNoticeCard,
  type RideNoticeLook,
} from '@/modules/ride-notices/components/RideNoticeCard'
import { useRideNoticesStore } from '@/modules/ride-notices/store/rideNoticesStore'
import type { MapRef } from '@/screens/main/mainMode'
import { focusMapCoordinate } from '@/screens/main/map/mapTargets'

interface RideNoticeOverlayProps {
  top: number
  mapRef: MapRef
}

export function RideNoticeOverlay({ top, mapRef }: RideNoticeOverlayProps) {
  const notices = useRideNoticesStore((s) => s.notices)
  const pins = useRideTogetherStore((s) => s.publicPins)
  const notice = notices.at(0)
  const ownLocation = useLocationStore((s) => (notice && s.liveLocationHistory.at(-1)) ?? null)
  if (!notice) return null

  return (
    <RideNoticeCard
      notice={notice}
      moreCount={notices.length - 1}
      ownLocation={ownLocation}
      onDismiss={dismissRideNotice}
      onShowOnMap={(location) =>
        focusMapCoordinate([location.longitude, location.latitude], mapRef)
      }
      look={signalLook(notice.key, pins)}
      style={[styles.position, { top }]}
    />
  )
}

function signalLook(
  key: string,
  pins: Parameters<typeof riderSignalNoticeRider>[1],
): RideNoticeLook | null {
  const rider = riderSignalNoticeRider(key, pins)
  const info = rider?.signal ? riderSignalKindInfo(rider.signal.kind) : null
  return rider && info ? riderSignalNoticeLook(info, rider.nick) : null
}

export function riderSignalNoticeLook(info: PinKindInfo, nick: string): RideNoticeLook {
  const hue = theme.palette[info.hue]
  return {
    icon: <PinKindBadge info={info} color={hue.color} size={36} strokeWidth={2} />,
    tone: { color: hue.color, text: hue.text },
    title: info.label,
    subject: nick || 'Rider',
  }
}

const styles = StyleSheet.create({
  position: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 30,
  },
})
