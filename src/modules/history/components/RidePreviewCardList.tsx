import type { ReactNode } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'

import { theme } from '@/constants/theme'
import {
  RidePreviewCard,
  RidePreviewCardSkeleton,
} from '@/modules/history/components/RidePreviewCard'
import { useRideFormat } from '@/modules/history/hooks/useRideFormat'
import { isLiveRide, rideMovingWindow, type HistorySession } from '@/modules/history/lib/sessions'

const SKELETON_COUNT = 3

interface RidePreviewStripProps {
  bleed: number
  children: ReactNode
}

export function RidePreviewStrip({ bleed, children }: RidePreviewStripProps) {
  return (
    <ScrollView
      horizontal
      style={{ marginHorizontal: -bleed }}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={[styles.list, { paddingHorizontal: bleed }]}
    >
      {children}
    </ScrollView>
  )
}

interface RidePreviewStripSkeletonProps {
  bleed: number
  accessibilityLabel: string
}

export function RidePreviewStripSkeleton({
  bleed,
  accessibilityLabel,
}: RidePreviewStripSkeletonProps) {
  return (
    <View
      style={[styles.list, styles.skeleton, { marginHorizontal: -bleed, paddingHorizontal: bleed }]}
      accessibilityLabel={accessibilityLabel}
    >
      {Array.from({ length: SKELETON_COUNT }, (_, index) => (
        <RidePreviewCardSkeleton key={index} index={index} />
      ))}
    </View>
  )
}

interface RidePreviewCardListProps {
  recording: boolean
  sessions: HistorySession[]
  onOpenRide: (session: HistorySession) => void
  firstTestID?: string
  bleed: number
}

export function RidePreviewCardList({
  recording,
  sessions,
  onOpenRide,
  firstTestID,
  bleed,
}: RidePreviewCardListProps) {
  const { formatRideDate, formatRideDetails, formatRideTime } = useRideFormat()
  return (
    <RidePreviewStrip bleed={bleed}>
      {sessions.map((session, index) => {
        const live = isLiveRide(session, Date.now())
        const window = rideMovingWindow(session) ?? {
          startMs: session.startAtMs,
          endMs: session.endAtMs,
        }
        return (
          <RidePreviewCard
            key={session.id}
            testID={index === 0 ? firstTestID : undefined}
            title={formatRideTime(window.startMs, window.endMs, live)}
            recording={recording && index === 0 && live}
            date={formatRideDate(window.startMs, window.endMs)}
            subtitle={formatRideDetails(window.endMs - window.startMs, session.distanceM)}
            routePoints={session.routePoints}
            color={theme.palette.purple.color}
            weather={session.weather}
            onPress={() => onOpenRide(session)}
          />
        )
      })}
    </RidePreviewStrip>
  )
}

const styles = StyleSheet.create({
  list: { gap: 10 },
  skeleton: { flexDirection: 'row', overflow: 'hidden' },
})
