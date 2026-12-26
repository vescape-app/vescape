import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { CheckIcon, XIcon } from 'phosphor-react-native'
import {
  RIDE_HAZARD_KINDS,
  type RideTogetherPin,
  type RideHazardKind,
  type RiderSignalKind,
} from 'vescape-core'

import { Banner } from '@/components/base/Banner'
import { Card } from '@/components/base/Card'
import { Button } from '@/components/base/Button'
import type { IconButtonTakeover } from '@/components/base/IconButton'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { theme } from '@/constants/theme'
import {
  RIDE_HAZARD_KIND_INFO,
  RIDER_SIGNAL_KIND_INFO,
  rideHazardKindInfo,
  riderSignalKindInfo,
  type PinKindInfo,
} from '@/modules/ride-together/constants/riderSignalKinds'
import { useActiveRiderSignal } from '@/modules/ride-together/hooks/useActiveRiderSignal'
import { topRiderSignal } from '@/modules/ride-together/lib/riderSignal'
import { PinKindBadge } from '@/modules/ride-together/components/PinKindBadge'
import { ownPin, useRideTogetherStore } from '@/modules/ride-together/store/rideTogetherStore'

export function useOwnRiderSignal(): RideTogetherPin | null {
  return useActiveRiderSignal(useRideTogetherStore((s) => ownPin(s, 'signal')))
}

function useOwnRideHazard(): RideTogetherPin | null {
  return useActiveRiderSignal(useRideTogetherStore((s) => ownPin(s, 'hazard')))
}

function useOthersTopSignal(): RideTogetherPin | null {
  const signal = useRideTogetherStore((s) =>
    s.relayClock
      ? topRiderSignal(
          s.rosterRows.flatMap((row) => (!row.isSelf && row.signal ? [row.signal] : [])),
          s.relayClock,
          (kind) => riderSignalKindInfo(kind)?.rank ?? null,
        )
      : null,
  )
  return useActiveRiderSignal(signal)
}

function signalTakeover(signal: RideTogetherPin | null): IconButtonTakeover | null {
  const info = signal ? riderSignalKindInfo(signal.kind) : null
  return info ? { icon: info.icon, accent: theme.palette[info.hue].color } : null
}

export function useOwnSignalTakeover(): IconButtonTakeover | null {
  return signalTakeover(useOwnRiderSignal())
}

export function useOthersSignalTakeover(): IconButtonTakeover | null {
  return signalTakeover(useOthersTopSignal())
}

const SIGNAL_ROWS: readonly (readonly RiderSignalKind[])[] = [
  ['serious', 'minor', 'down'],
  ['battery', 'tire', 'overheat', 'board'],
  ['wait', 'break'],
]

export function RiderSignalPicker({ onDone }: { onDone: () => void }) {
  const availability = useRideTogetherStore((s) => s.signalAvailability)
  const sendSignal = useRideTogetherStore((s) => s.sendSignal)
  const clearSignal = useRideTogetherStore((s) => s.clearSignal)
  const sendHazard = useRideTogetherStore((s) => s.sendHazard)
  const clearHazard = useRideTogetherStore((s) => s.clearHazard)
  const ownSignal = useOwnRiderSignal()
  const ownHazard = useOwnRideHazard()
  const needsLocation = !availability.hasRecentFix
  const signalDisabled = needsLocation || ownSignal !== null
  const privacyWarning = availability.insidePrivacyZone ? (
    <View style={styles.privacyWarning}>
      <Banner
        variant="warning"
        title="Inside a Privacy Zone"
        message="Your position is hidden here, but a signal shows the group where you are."
      />
    </View>
  ) : null
  const then = (action: () => void) => () => {
    action()
    onDone()
  }

  return (
    <View style={styles.picker}>
      <Text variant="section" tone="secondary" style={styles.section}>
        Signal
      </Text>
      <Text variant="paragraph" tone="muted">
        Tell your crew what's up. They hear it and see where you are until you tap I'm OK.
      </Text>
      {needsLocation ? (
        <Banner variant="info" title="Waiting for GPS…" message="Signals need your location." />
      ) : ownSignal ? null : (
        privacyWarning
      )}
      <View>
        <View
          style={styles.picker}
          accessibilityElementsHidden={ownSignal !== null}
          importantForAccessibility={ownSignal ? 'no-hide-descendants' : 'auto'}
        >
          {SIGNAL_ROWS.map((row) => (
            <View key={row.join()} style={styles.row}>
              {row.map((kind) => (
                <PinTile
                  key={kind}
                  info={RIDER_SIGNAL_KIND_INFO[kind]}
                  emphasis={RIDER_SIGNAL_KIND_INFO[kind].emphasis}
                  disabled={signalDisabled}
                  onPress={then(() => sendSignal(kind))}
                />
              ))}
            </View>
          ))}
        </View>
        {ownSignal ? (
          <View style={styles.signalOverlay} pointerEvents="box-none">
            <OwnPin info={riderSignalKindInfo(ownSignal.kind)} notice={privacyWarning}>
              <Button
                label="I'm OK"
                icon={CheckIcon}
                variant="success"
                size="sm"
                onPress={clearSignal}
                accessibilityLabel="Dismiss my signal"
              />
            </OwnPin>
          </View>
        ) : null}
      </View>
      {availability.hazardsSupported ? (
        <>
          <Text variant="section" tone="secondary" style={styles.section}>
            Hazard ahead
          </Text>
          <Text variant="paragraph" tone="muted">
            Pins this spot. Riders hear it when they get close.
          </Text>
          <View style={styles.row}>
            {RIDE_HAZARD_KINDS.map((kind: RideHazardKind) => (
              <PinTile
                key={kind}
                info={RIDE_HAZARD_KIND_INFO[kind]}
                disabled={needsLocation}
                onPress={then(() => sendHazard(kind))}
              />
            ))}
          </View>
          {ownHazard ? (
            <OwnPin info={rideHazardKindInfo(ownHazard.kind)}>
              <Button
                label="Clear"
                icon={XIcon}
                variant="secondary"
                size="sm"
                onPress={then(clearHazard)}
                accessibilityLabel="Clear my hazard"
              />
            </OwnPin>
          ) : null}
        </>
      ) : null}
    </View>
  )
}

function PinTile({
  info,
  emphasis = false,
  disabled,
  onPress,
}: {
  info: PinKindInfo
  emphasis?: boolean
  disabled: boolean
  onPress: () => void
}) {
  const { label, hue } = info
  return (
    <Touchable
      onPress={onPress}
      disabled={disabled}
      accessibilityLabel={label}
      style={[
        styles.tile,
        {
          backgroundColor: theme.control.background,
          borderColor: emphasis ? theme.alpha(theme.palette[hue].color, 0.4) : theme.control.border,
        },
        disabled && styles.disabled,
      ]}
    >
      {emphasis ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            styles.tileWash,
            { backgroundColor: theme.alpha(theme.palette[hue].color, 0.12) },
          ]}
        />
      ) : null}
      <PinKindBadge info={info} color={theme.palette[hue].color} size={54} strokeWidth={1.5} />
      <Text
        variant="detail"
        weight="600"
        style={styles.tileLabel}
        numberOfLines={label.includes(' ') ? 2 : 1}
        adjustsFontSizeToFit
        minimumFontScale={0.7}
      >
        {label}
      </Text>
    </Touchable>
  )
}

function OwnPin({
  info,
  children,
  notice,
}: {
  info: PinKindInfo | null
  children: ReactNode
  notice?: ReactNode
}) {
  if (!info) return null
  return (
    <Card raised padding="md" style={styles.own}>
      <View style={styles.ownRow}>
        <PinKindBadge
          info={info}
          color={theme.palette[info.hue].color}
          size={48}
          strokeWidth={1.5}
        />
        <View style={styles.ownText}>
          <Text variant="label" weight="700">
            {info.label}
          </Text>
          <Text variant="hint" tone="secondary">
            Active
          </Text>
        </View>
        {children}
      </View>
      {notice}
    </Card>
  )
}

const styles = StyleSheet.create({
  picker: {
    gap: 12,
  },
  privacyWarning: { paddingTop: 8 },
  section: { marginTop: 4 },
  row: {
    flexDirection: 'row',
    gap: 8,
  },
  tile: {
    flex: 1,
    alignItems: 'center',
    gap: 8,
    paddingVertical: 14,
    paddingHorizontal: 6,
    borderRadius: 14,
    borderWidth: 1,
  },
  tileWash: {
    borderRadius: 13,
  },
  tileLabel: { textAlign: 'center' },
  disabled: {
    opacity: 0.4,
  },
  signalOverlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  own: { gap: 18 },
  ownRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  ownText: {
    flex: 1,
    gap: 2,
  },
})
