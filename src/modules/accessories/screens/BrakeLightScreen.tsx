import type { TrioIcons } from '@/components/base/IconTrio'
import { PageScrollView } from '@/components/base/PageScrollView'
import { useEffect, useRef, useState } from 'react'
import { AppState, StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import {
  LetterCirclePIcon,
  LightbulbFilamentIcon,
  SlidersHorizontalIcon,
} from 'phosphor-react-native'
import {
  saveBrakeLightSettings,
  setBrakeLightPreview,
  type BrakeLightSettings,
  type BrakeLightMode,
} from 'vescape-core'

import { Text } from '@/components/base/Text'
import { Stepper } from '@/components/forms/Stepper'
import { SegmentedToggle } from '@/components/controls/SegmentedToggle'
import { IconHero } from '@/components/settings/IconHero'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { BrakeLightStates } from '@/modules/accessories/components/BrakeLightStates'
import { CapabilityEnabledControl } from '@/modules/accessories/components/CapabilityEnabledControl'
import { useSavedAccessory } from '@/modules/accessories/store/accessoryStore'
import { theme } from '@/constants/theme'

const PREVIEW_SECONDS = 10

const BRAKE_LIGHT_ICONS: TrioIcons = [
  { icon: SlidersHorizontalIcon, accent: 'orange' },
  { icon: LightbulbFilamentIcon, accent: 'red' },
  { icon: LetterCirclePIcon, accent: 'blue' },
]

export function BrakeLightScreen({
  accessoryId,
  capabilityId,
}: {
  accessoryId: string
  capabilityId: string
}) {
  const accessory = useSavedAccessory(accessoryId)
  const capability = accessory?.capabilities.find(
    (entry) => entry.id === capabilityId && entry.type === 'brake_light',
  )
  const [draft, setDraft] = useState<BrakeLightSettings | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null)
  const latest = useRef<BrakeLightSettings | null>(null)
  const revision = useRef(0)
  const saved = capability?.brakeLight
  useEffect(() => {
    if (!saved || latest.current) return
    latest.current = saved
    setDraft(saved)
  }, [saved])

  useEffect(() => {
    const release = () => {
      void setBrakeLightPreview(accessoryId, capabilityId, null)
    }
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') release()
    })
    return () => {
      subscription.remove()
      release()
    }
  }, [accessoryId, capabilityId])

  const held = capability?.lightPreview ?? null
  useEffect(() => {
    if (!held) {
      setSecondsLeft(null)
      return
    }
    setSecondsLeft(PREVIEW_SECONDS)
    const timer = setInterval(() => {
      setSecondsLeft((current) => {
        if (current == null) return null
        if (current > 1) return current - 1
        void setBrakeLightPreview(accessoryId, capabilityId, null)
        return null
      })
    }, 1000)
    return () => clearInterval(timer)
  }, [held, accessoryId, capabilityId])

  const edit = (patch: Partial<BrakeLightSettings>) => {
    if (!latest.current) return
    const next = { ...latest.current, ...patch }
    latest.current = next
    setDraft(next)
    const mutation = ++revision.current
    void saveBrakeLightSettings(accessoryId, capabilityId, next)
      .then((ok) => {
        if (revision.current === mutation)
          setProblem(ok ? null : 'Could not save. Change the setting again to retry.')
      })
      .catch(() => {
        if (revision.current === mutation)
          setProblem('Could not save. Change the setting again to retry.')
      })
  }
  const preview = (mode: BrakeLightMode | null) => {
    void setBrakeLightPreview(accessoryId, capabilityId, mode)
      .then((accepted) => {
        setProblem(accepted ? null : 'Park the Board before starting a preview.')
      })
      .catch(() => setProblem('Preview could not start.'))
  }

  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icons={BRAKE_LIGHT_ICONS}
          title="Brake light"
          description="Drives the light from the Board’s own telemetry, on whichever Board you are riding."
        />
        {!accessory || !capability || !draft ? (
          <Text style={styles.hint}>Brake light not available.</Text>
        ) : (
          <>
            <CapabilityEnabledControl
              accessoryId={accessoryId}
              capability={capability}
              accent={theme.palette.red.color}
            />

            <SettingsSectionTitle>Light states</SettingsSectionTitle>
            <BrakeLightStates
              activeMode={capability.lightPreview ?? capability.lightMode ?? null}
              previewMode={capability.lightPreview ?? null}
              parked={draft.parked}
              previewSecondsLeft={secondsLeft}
              disabled={accessory.phase !== 'connected' || capability.enabled === false}
              onPreview={preview}
            />

            <SettingsSectionTitle>Behaviour</SettingsSectionTitle>
            <SettingsCard>
              <SettingsRow
                icon={SlidersHorizontalIcon}
                iconColor={theme.palette.orange.color}
                label="Sensitivity"
                hint="Higher reacts to gentler slowing, in either direction."
                right={
                  <Stepper
                    value={draft.sensitivity}
                    unit="%"
                    min={1}
                    max={100}
                    step={5}
                    onChange={(sensitivity) => edit({ sensitivity })}
                    testIDPrefix="brake-light-sensitivity"
                  />
                }
              />
              <SettingsRow
                icon={LetterCirclePIcon}
                iconColor={theme.palette.blue.color}
                label="While parked"
                hint="What the light does once the Board stops."
                right={
                  <SegmentedToggle
                    options={[
                      { value: 'off', label: 'Off' },
                      { value: 'glow', label: 'Glow' },
                    ]}
                    value={draft.parked}
                    onChange={(parked) => edit({ parked })}
                    variant="secondary"
                    testID="brake-light-parked"
                  />
                }
              />
            </SettingsCard>

            {problem ? <Text style={styles.problem}>{problem}</Text> : null}
          </>
        )}
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.neutral.bg },
  content: { padding: 12, gap: 10, paddingBottom: 40 },
  hint: { color: theme.neutral.textMuted, fontSize: 12, lineHeight: 16 },
  problem: { color: theme.palette.red.color, fontSize: 12 },
})
