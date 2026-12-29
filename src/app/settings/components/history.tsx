import { PageScrollView } from '@/components/base/PageScrollView'
import { StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useState } from 'react'

import { SurfaceProvider } from '@/components/controls/surface'
import { IconHero } from '@/components/settings/IconHero'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow, ToggleRow } from '@/components/dev/ShowcaseControls'
import { theme } from '@/constants/theme'
import { HistoryRideLabel } from '@/modules/history/components/HistoryRideLabel'
import { RouteSparkline } from '@/modules/history/components/RouteSparkline'
import { RidePreviewCard } from '@/modules/history/components/RidePreviewCard'
import {
  RidePreviewStrip,
  RidePreviewStripSkeleton,
} from '@/modules/history/components/RidePreviewCardList'
import type { RoutePoint } from '@/modules/history/lib/routePreview'
import { ProfileStatsDetails } from '@/modules/profile/components/ProfileStatsDetails'
import { currentProfileMonth } from '@/modules/profile/lib/profileStats'
import { HistoryRideRowShowcase } from '@/screens/showcase/history/HistoryRideRowShowcase'
import { SHOWCASE_ICONS } from '@/screens/showcase/showcaseIcons'

const PREVIEW_ROUTES: Record<string, RoutePoint[]> = {
  corners: [
    { latitude: 52, longitude: 18 },
    { latitude: 52.001, longitude: 18 },
    { latitude: 52.001, longitude: 18.0015 },
    { latitude: 52.0005, longitude: 18.0015 },
    { latitude: 52.0005, longitude: 18.002 },
  ],
  straight: [
    { latitude: 52, longitude: 18 },
    { latitude: 52, longitude: 18.002 },
  ],
  gap: [
    { latitude: 52, longitude: 18 },
    { latitude: 52.001, longitude: 18 },
    { latitude: 52.001, longitude: 18.0015, breakBefore: true },
    { latitude: 52.0005, longitude: 18.0015 },
  ],
  empty: [],
}

function RouteSparklineShowcase() {
  const [route, setRoute] = useState('corners')
  const [endpoints, setEndpoints] = useState(true)
  const [map, setMap] = useState(false)
  return (
    <ShowcaseCard
      name="RouteSparkline"
      controls={
        <>
          <ChipRow
            label="route"
            options={Object.keys(PREVIEW_ROUTES)}
            selected={route}
            onSelect={setRoute}
          />
          <ToggleRow label="endpoints" value={endpoints} onToggle={setEndpoints} />
          <ToggleRow label="map" value={map} onToggle={setMap} />
        </>
      }
    >
      <RouteSparkline
        points={PREVIEW_ROUTES[route]}
        width={74}
        height={52}
        endpoints={endpoints}
        map={map}
      />
      <RouteSparkline
        points={PREVIEW_ROUTES[route]}
        width={148}
        height={104}
        endpoints={endpoints}
        map={map}
      />
    </ShowcaseCard>
  )
}

function RidePreviewCardShowcase() {
  const [route, setRoute] = useState('corners')
  const [loading, setLoading] = useState(false)
  const [recording, setRecording] = useState(true)
  return (
    <ShowcaseCard
      name="RidePreviewCard · RidePreviewStrip"
      controls={
        <>
          <ToggleRow label="loading" value={loading} onToggle={setLoading} />
          <ToggleRow label="recording" value={recording} onToggle={setRecording} />
          <ChipRow
            label="route"
            options={Object.keys(PREVIEW_ROUTES)}
            selected={route}
            onSelect={setRoute}
          />
        </>
      }
    >
      {loading ? (
        <RidePreviewStripSkeleton bleed={0} accessibilityLabel="Loading rides" />
      ) : (
        <RidePreviewStrip bleed={0}>
          <RidePreviewCard
            title={recording ? '15:29 – now' : '15:29 – 15:30'}
            recording={recording}
            date="11 Sep 2026"
            subtitle="1 min · 0.80 km · 23 km/h"
            routePoints={PREVIEW_ROUTES[route]}
            color={theme.palette.purple.color}
            map={false}
            weather={{
              icon: 'cloud',
              minTemperatureC: 8,
              maxTemperatureC: 20,
              maxGustKmh: 30,
              rainMinutes: 0,
            }}
            onPress={() => undefined}
          />
          <RidePreviewCard
            title="Evening ride"
            date="10 Oct 2026"
            subtitle="12 min · 3.45 km"
            routePoints={PREVIEW_ROUTES[route]}
            color={theme.palette.amber.color}
            map={false}
            onPress={() => undefined}
          />
          <RidePreviewCard
            title="Morning loop"
            date="9 Oct 2026"
            subtitle="25 min · 7.10 km"
            routePoints={PREVIEW_ROUTES[route]}
            color={theme.palette.purple.color}
            map={false}
            onPress={() => undefined}
          />
        </RidePreviewStrip>
      )}
    </ShowcaseCard>
  )
}

const STATS = {
  distanceM: 180_000,
  rideCount: 8,
  rideTimeMs: 12_600_000,
  topSpeedKmh: 31,
  avgSpeedKmh: 19,
  longestRideM: 29_000,
  batteryUsedWh: 940,
  batteryRegenWh: 61,
}

function ProfileStatsDetailsShowcase() {
  const [empty, setEmpty] = useState(false)
  const { year, month } = currentProfileMonth()
  const months = [44, 24, 16, 29, 33, 12, 22].map((km, index, samples) => ({
    ...currentProfileMonth(new Date(year, month - samples.length + index, 1)),
    stats: { ...STATS, distanceM: km * 1000 },
  }))

  return (
    <ShowcaseCard
      name="ProfileStatsDetails"
      controls={<ToggleRow label="empty" value={empty} onToggle={setEmpty} />}
    >
      <ProfileStatsDetails
        today={empty ? undefined : { ...STATS, rideCount: 1, distanceM: 12_000 }}
        total={empty ? null : STATS}
        months={empty ? [] : months}
      />
    </ShowcaseCard>
  )
}

function HistoryRideLabelShowcase() {
  return (
    <ShowcaseCard name="HistoryRideLabel (both surfaces)">
      <View style={styles.surfacePair}>
        <SurfaceProvider surface="neutral">
          <View style={styles.neutralStage}>
            <HistoryRideLabel
              title="17:15 - 17:28"
              subtitle="13 min · 4.14 km"
              details="Neutral surface"
              fill={false}
            />
          </View>
        </SurfaceProvider>
        <SurfaceProvider surface="control">
          <View style={styles.controlStage}>
            <HistoryRideLabel
              title="17:15 - 17:28"
              subtitle="13 min · 4.14 km"
              details="Control surface"
              compact
              fill={false}
            />
          </View>
        </SurfaceProvider>
      </View>
    </ShowcaseCard>
  )
}

export default function HistoryComponentsPage() {
  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icons={SHOWCASE_ICONS.history}
          description="RouteSparkline, RidePreviewCard, RidePreviewStrip, HistoryRideRow, HistoryRideLabel."
        />
        <HistoryRideLabelShowcase />
        <ProfileStatsDetailsShowcase />
        <RidePreviewCardShowcase />
        <RouteSparklineShowcase />
        <HistoryRideRowShowcase />
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.neutral.bg },
  content: { padding: 12, gap: 12, paddingBottom: 40 },
  surfacePair: { gap: 10 },
  neutralStage: {
    backgroundColor: theme.neutral.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.neutral.border,
    padding: 12,
  },
  controlStage: {
    backgroundColor: theme.control.background,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.control.border,
    padding: 12,
  },
})
