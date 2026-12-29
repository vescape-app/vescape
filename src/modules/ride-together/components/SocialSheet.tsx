import { useMemo } from 'react'
import { View } from 'react-native'
import { useRouter } from 'expo-router'
import { CaretRightIcon, WarningIcon } from 'phosphor-react-native'
import type { PublicRideStatus } from 'vescape-core'
import { Button } from '@/components/base/Button'
import { Placeholder } from '@/components/base/Placeholder'
import { useBleStore } from '@/modules/board/store/bleStore'
import { useRideTogetherStore } from '@/modules/ride-together/store/rideTogetherStore'
import { useMinuteNow } from '@/hooks/useMinuteNow'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { useRenderRateWarning } from '@/hooks/useRenderRateWarning'
import {
  publicRideChoice,
  publicRideEndLabel,
  publicRidePresetEnds,
  publicRideTimeLeft,
} from '@/modules/ride-together/lib/publicRide'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { PublicRideManualAction } from '@/modules/ride-together/components/PublicRideManualAction'
import { PublicRideSelector } from '@/modules/ride-together/components/PublicRideSelector'
import { AccountPill } from '@/modules/profile/components/AccountPill'
import { useDeviceAccountReady } from '@/modules/profile/hooks/useDeviceAccountReady'
import { useRiderProfileStore } from '@/modules/profile/store/riderProfileStore'
import { routes } from '@/navigation/routes'
import { SocialRiderPanel, type SocialRiderPanelProps } from './SocialRiderPanel'

export function SocialSheet(props: SocialRiderPanelProps) {
  const styles = useStyles()
  return (
    <View testID="social-sheet" style={styles.list}>
      <PublicRideWidget onNavigate={props.onNavigate} />
      <SocialRiderPanel {...props} />
    </View>
  )
}

const ENDED: Record<NonNullable<PublicRideStatus['reason']>, string> = {
  replaced: 'Another phone took over',
  'end-time': 'Your public ride time is up',
  'away-expired': 'Off until you reconnect',
  'signed-out': 'Off: you signed out',
  refused: 'The server turned it off',
}

function PublicRideWidget({ onNavigate }: { onNavigate?: () => void }) {
  const styles = useStyles()
  useRenderRateWarning('PublicRideWidget')
  const router = useRouter()
  const connection = useRideTogetherStore((s) => s.connection)
  const status = useRideTogetherStore((s) => s.publicRide)
  const boardConnected = useBleStore((s) => s.status === 'connected')
  const setPublicRide = useRideTogetherStore((s) => s.setPublicRide)
  const setPublicRideVisibility = useRideTogetherStore((s) => s.setPublicRideVisibility)
  const setManualSharing = useRideTogetherStore((s) => s.setManualPublicRideSharing)
  const signedIn = useDeviceAccountReady()
  const hasNick = useRiderProfileStore((s) => s.profile?.nick != null)
  const profileLoaded = useRiderProfileStore((s) => s.loaded)
  const profileError = useRiderProfileStore((s) => s.error)
  const statusAt = useRideTogetherStore((s) => s.publicRideAt)
  const nowMs = Math.max(useMinuteNow(true, status.until), statusAt)
  const { timeFormat, dateFormat } = useUserPreferences()
  const presetEnds = useMemo(
    () => publicRidePresetEnds(nowMs, timeFormat, dateFormat),
    [dateFormat, nowMs, timeFormat],
  )

  if (connection === 'blocked') {
    return (
      <View style={styles.card}>
        {!signedIn ? (
          <View style={styles.blockedAction}>
            <AccountPill onNavigate={onNavigate} />
          </View>
        ) : null}
        <Placeholder compact icon={WarningIcon} description="Not available in this version." />
      </View>
    )
  }

  const needsNick = signedIn && profileLoaded && !hasNick
  const setupAction = !signedIn ? (
    <AccountPill signInSize="lg" onNavigate={onNavigate} />
  ) : needsNick ? (
    <Button
      label="Set a nick to ride public"
      size="lg"
      variant="success"
      icon={CaretRightIcon}
      iconPosition="right"
      onPress={() => {
        onNavigate?.()
        router.push(routes.account)
      }}
    />
  ) : null
  const ready = signedIn && hasNick && status.supported
  const hint = !signedIn
    ? null
    : !hasNick
      ? !profileLoaded
        ? profileError
          ? 'Can’t load profile, retrying…'
          : 'Loading your rider profile…'
        : null
      : !status.supported
        ? connection === 'connected'
          ? 'Not available on this server yet'
          : 'Connecting to server…'
        : status.visibility === 'friends' && !status.visibilitySupported
          ? connection === 'connected'
            ? 'Not available on this server yet'
            : 'Connecting to server…'
          : status.activation === 'off' && status.reason
            ? ENDED[status.reason]
            : null

  const choice = publicRideChoice(status, nowMs)
  const timeLeft =
    ready && status.activation !== 'off' ? publicRideTimeLeft(status.until, nowMs) : null
  const running =
    timeLeft && status.until != null && choice.mode === 'hours'
      ? {
          hours: choice.hours,
          left: timeLeft,
          end: publicRideEndLabel(status.until, nowMs, timeFormat, dateFormat),
        }
      : null

  return (
    <View style={styles.publicRide}>
      <PublicRideSelector
        value={choice}
        visibility={status.visibility}
        visibilitySupported={status.visibilitySupported}
        running={running}
        presetEnds={presetEnds}
        activation={status.activation}
        live={status.live}
        boardConnected={boardConnected}
        notice={hint}
        overlayAction={setupAction}
        disabled={!ready}
        onValueChange={setPublicRide}
        onVisibilityChange={setPublicRideVisibility}
      />
      {ready && (status.activation === 'waiting' || status.activation === 'phone') ? (
        <PublicRideManualAction activation={status.activation} onChange={setManualSharing} />
      ) : null}
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
  card: {
    gap: 10,
    padding: 14,
    borderRadius: 16,
    backgroundColor: t.neutral.surfaceDeep,
  },
  publicRide: { gap: 10 },
  blockedAction: { alignSelf: 'flex-end' },
  list: {
    gap: 12,
  },
}))
