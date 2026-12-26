import { ActivityIndicator, StyleSheet, View } from 'react-native'
import { Banner } from '@/components/base/Banner'
import { ChartLineUpIcon } from 'phosphor-react-native'

import { Placeholder } from '@/components/base/Placeholder'
import type { OpenRecordRide } from '@/modules/profile/hooks/useProfileStatItems'
import { useProfileStats } from '@/modules/profile/hooks/useProfileStats'
import { ProfileStatsDetails } from '@/modules/profile/components/ProfileStatsDetails'
import { theme } from '@/constants/theme'

interface RideStatsSectionProps {
  onOpenRecordRide?: OpenRecordRide
}

export function RideStatsSection({ onOpenRecordRide }: RideStatsSectionProps) {
  const { total, today, monthStats, loading, error, empty } = useProfileStats(true, true)

  return (
    <View testID="profile-stats-section" style={styles.section}>
      {error && !loading ? (
        <Banner
          variant="error"
          title="Could not load profile stats"
          message="Restart the app to try again"
        />
      ) : empty && !loading ? (
        <Placeholder
          icon={ChartLineUpIcon}
          title="No riding stats yet"
          description="Record a ride and your totals appear here"
          style={styles.empty}
        />
      ) : null}

      <ProfileStatsDetails
        today={today.rideCount > 0 ? today : undefined}
        total={loading || empty || error ? null : total}
        months={monthStats}
        loading={loading}
        unavailable={Boolean(error)}
        onOpenRecordRide={onOpenRecordRide}
      />

      {loading ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator size="small" color={theme.palette.sky.color} />
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  section: {
    gap: 12,
  },
  empty: {
    minHeight: 260,
    paddingVertical: 32,
  },
  loadingWrap: {
    padding: 18,
    alignItems: 'center',
  },
})
