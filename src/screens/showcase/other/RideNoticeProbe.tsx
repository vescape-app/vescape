import { StyleSheet, View } from 'react-native'
import { devClearRideNotice, devPostRideNotice, type RideNotice } from 'vescape-core'

import { Button } from '@/components/base/Button'
import { Card } from '@/components/base/Card'
import { Text } from '@/components/base/Text'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme } from '@/constants/theme'
import { offsetCoordinate } from '@/helpers/mapGeometry'
import { useLocationStore } from '@/modules/location/store/locationStore'
import { useRideNoticesStore } from '@/modules/ride-notices/store/rideNoticesStore'

const SEVERITIES: RideNotice['severity'][] = ['info', 'warning', 'critical']
const FALLBACK_POSITION: [number, number] = [21.0122, 52.2297]
const TEST_TTL_MS = 10 * 60_000

const TITLES: Record<RideNotice['severity'], string> = {
  info: 'Rider waiting ahead',
  warning: 'Rider needs a hand',
  critical: 'Rider down',
}

export function RideNoticeProbe() {
  const notices = useRideNoticesStore((s) => s.notices)
  const lastFix = useLocationStore((s) => s.liveLocationHistory.at(-1) ?? null)

  const post = (severity: RideNotice['severity'], located: boolean) => {
    const now = Date.now()
    const [lng, lat] = offsetCoordinate(
      lastFix ? [lastFix.longitude, lastFix.latitude] : FALLBACK_POSITION,
      Math.random() * 360,
      300 + Math.random() * 1500,
    )
    devPostRideNotice({
      key: `dev:${severity}:${located ? 'located' : 'plain'}`,
      revision: String(now),
      severity,
      title: TITLES[severity],
      details: located ? 'Test notice with a location.' : 'Test notice without a location.',
      postedAt: now,
      expiresAt: now + TEST_TTL_MS,
      ...(located ? { lat, lng } : {}),
    })
  }

  return (
    <>
      <SettingsSectionTitle>Ride Notices</SettingsSectionTitle>
      <Card raised style={styles.card}>
        <Text variant="caption" tone="dim" style={styles.hint}>
          Posts a test notice through the native engine. Re-posting a button bumps its revision,
          showing it again if dismissed. Expires in 10 min.
        </Text>
        {[true, false].map((located) => (
          <View key={String(located)} style={styles.row}>
            {SEVERITIES.map((severity) => (
              <Button
                key={severity}
                label={`${severity}${located ? ' + loc' : ''}`}
                size="sm"
                style={styles.button}
                onPress={() => post(severity, located)}
              />
            ))}
          </View>
        ))}
        {notices.map((notice) => (
          <View key={notice.id} style={styles.noticeRow}>
            <Text variant="hint" tone="secondary" style={styles.noticeText} numberOfLines={1}>
              #{notice.id} r{notice.rev} · {notice.severity} · {notice.key}
            </Text>
            <Button
              label="Clear"
              variant="link"
              accent={theme.status.error.color}
              onPress={() => devClearRideNotice(notice.key)}
            />
          </View>
        ))}
      </Card>
    </>
  )
}

const styles = StyleSheet.create({
  card: {
    padding: 14,
  },
  hint: {
    lineHeight: 16,
  },
  row: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  button: {
    flex: 1,
  },
  noticeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
  },
  noticeText: {
    flex: 1,
  },
})
