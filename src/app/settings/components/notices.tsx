import { useState } from 'react'
import { StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import type { RideNotice, RiderSignalKind } from 'vescape-core'

import { PageScrollView } from '@/components/base/PageScrollView'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow, ToggleRow } from '@/components/dev/ShowcaseControls'
import { theme } from '@/constants/theme'
import { UserPreferencesContext, useUserPreferences } from '@/hooks/useUserPreferences'
import { RIDER_SIGNAL_KIND_INFO } from '@/modules/ride-together/constants/riderSignalKinds'
import { RideNoticeCard } from '@/modules/ride-notices/components/RideNoticeCard'
import { riderSignalNoticeLook } from '@/screens/main/overlays/RideNoticeOverlay'
import { IconHero } from '@/components/settings/IconHero'
import { SHOWCASE_ICONS } from '@/screens/showcase/showcaseIcons'

const OWN_LOCATION = { latitude: 52.2297, longitude: 21.0122 }

const TITLES: Record<RideNotice['severity'], { title: string; details: string }> = {
  critical: { title: 'Rider down', details: 'Kuba raised a signal 1.2 km behind you.' },
  warning: { title: 'Rider needs a hand', details: 'Ola stopped and asked for help.' },
  info: { title: 'Rider waiting ahead', details: 'Marta is waiting at the crossing.' },
}

export default function NoticesShowcase() {
  const [severity, setSeverity] = useState<RideNotice['severity']>('critical')
  const [located, setLocated] = useState(true)
  const [more, setMore] = useState(true)
  const [distanceUnit, setDistanceUnit] = useState<'km' | 'mi'>('km')
  const [dismissed, setDismissed] = useState(false)
  const [signal, setSignal] = useState<RiderSignalKind | 'none'>('tire')

  const notice: RideNotice = {
    id: 1,
    rev: 1,
    key: 'showcase',
    severity,
    ...TITLES[severity],
    ...(signal === 'none' ? {} : { details: '' }),
    postedAt: Date.now() - 4 * 60_000,
    location: located ? { lat: 52.2405, lng: 21.0122 } : null,
    expiresAt: null,
  }

  const preferences = useUserPreferences()
  const previewPreferences = { ...preferences, distanceUnit }

  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icons={SHOWCASE_ICONS.notices}
          description="Notices shown while riding, in every severity."
        />
        <UserPreferencesContext value={previewPreferences}>
          <ShowcaseCard
            name="RideNoticeCard"
            controls={
              <>
                <ChipRow
                  label="severity"
                  options={['critical', 'warning', 'info']}
                  selected={severity}
                  onSelect={(value) => setSeverity(value as RideNotice['severity'])}
                />
                <ChipRow
                  label="rider signal"
                  options={['none', 'tire', 'minor', 'serious', 'battery', 'wait']}
                  selected={signal}
                  onSelect={(value) => setSignal(value as RiderSignalKind | 'none')}
                />
                <ToggleRow label="location" value={located} onToggle={setLocated} />
                <ToggleRow label="+N more" value={more} onToggle={setMore} />
                <ChipRow
                  label="units"
                  options={['km', 'mi']}
                  selected={distanceUnit}
                  onSelect={(value) => setDistanceUnit(value as 'km' | 'mi')}
                />
                <ToggleRow label="dismissed" value={dismissed} onToggle={setDismissed} />
              </>
            }
          >
            {dismissed ? null : (
              <RideNoticeCard
                notice={notice}
                moreCount={more ? 2 : 0}
                ownLocation={OWN_LOCATION}
                onDismiss={() => setDismissed(true)}
                onShowOnMap={() => undefined}
                look={
                  signal === 'none'
                    ? null
                    : riderSignalNoticeLook(RIDER_SIGNAL_KIND_INFO[signal], 'Kuba')
                }
              />
            )}
          </ShowcaseCard>
        </UserPreferencesContext>
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.neutral.bg },
  content: { padding: 12, gap: 12, paddingBottom: 40 },
})
