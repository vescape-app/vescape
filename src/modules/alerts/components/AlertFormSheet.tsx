import { useAsyncAction } from '@/hooks/useAsyncAction'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import {
  speedFromKmh,
  speedInputToKmh,
  speedUnit,
  temperatureFromC,
  temperatureInputToC,
  temperatureSymbol,
} from '@/helpers/units'
import { errorMessage } from '@/helpers/error'
import { useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { ChatTextIcon, PlusIcon, RadioactiveIcon, WaveformIcon } from 'phosphor-react-native'
import { ALERT_BEEP_COUNT_DEFAULT, ALERT_BEEP_COUNT_RANGE, type AlertSpec } from 'vescape-core'

import { Button } from '@/components/base/Button'
import { InlineError } from '@/components/base/InlineError'
import { Text } from '@/components/base/Text'
import { SoundPicker } from '@/components/forms/SoundPicker'
import { Stepper } from '@/components/forms/Stepper'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { EdgeDrawer } from '@/components/overlays/EdgeDrawer'
import { theme } from '@/constants/theme'
import { AlertMessageField } from '@/modules/alerts/components/AlertMessageField'
import { AlertTypeTabs } from '@/modules/alerts/components/AlertTypeTabs'
import { RepeatField } from '@/modules/alerts/components/AlertFormFields'
import {
  getAlertDialConfig,
  getDefaultMessageTemplate,
  getEditFormDefaults,
  getNewFormDefaults,
  getPresetsForCategory,
  mySoundOptions,
} from '@/modules/alerts/lib/alertFormDefaults'
import { useMySounds } from '@/modules/alerts/hooks/useMySounds'
import {
  ALERT_SEVERITY_DEFAULT,
  type AlertSeverity,
  formatSlotAlertSound,
  customVoiceKey,
  formatTtsAlertSound,
  formatVoiceAlertSound,
  slotSoundPart,
} from '@/modules/alerts/lib/alertSoundString'
import type { AlertRuleDraft } from '@/modules/alerts/store/alertsStore'
import type { DraftAlertRule } from '@/modules/alerts/lib/customAlertRules'
import type { DerivedBatteryConfig } from '@/modules/battery/lib/types'
import type { TelemetryAlertTab as AlertTab } from '@/modules/board/constants/telemetryThresholds'
import { TuneDial } from '@/modules/tune/components/TuneDial'

interface AlertFormSheetProps {
  visible: boolean
  controlId: string
  unit: string
  editRule: DraftAlertRule | null
  batteryConfig: DerivedBatteryConfig | null
  error: string | null
  onRequestClose(): void
  onClosed(): void
  onSave(draft: AlertRuleDraft): Promise<void>
}

function messageSpec(
  tts: boolean,
  voiceKey: string | null,
  severity: AlertSeverity,
  template: string,
): string {
  return tts || voiceKey == null
    ? formatTtsAlertSound(severity, template)
    : formatVoiceAlertSound(severity)
}

function buildAlertDialAdapter(
  controlId: AlertFormSheetProps['controlId'],
  dialConfig: { min: number; max: number; unit: string },
  distanceUnit: 'km' | 'mi',
  temperatureUnit: 'celsius' | 'fahrenheit',
) {
  if (controlId === 'speed') {
    return {
      dialUnit: speedUnit(distanceUnit),
      displayDecimals: 1,
      toDisplay: (value: number) => speedFromKmh(value, distanceUnit),
      toCanonical: (next: number, current: number) =>
        speedInputToKmh(next, current, distanceUnit, dialConfig.min, dialConfig.max),
    }
  }
  if (controlId === 'motor-temp' || controlId === 'controller-temp') {
    return {
      dialUnit: temperatureSymbol(temperatureUnit),
      displayDecimals: undefined,
      toDisplay: (value: number) => temperatureFromC(value, temperatureUnit),
      toCanonical: (next: number, current: number) =>
        temperatureInputToC(next, current, temperatureUnit, dialConfig.min, dialConfig.max),
    }
  }
  return {
    dialUnit: dialConfig.unit,
    displayDecimals: undefined,
    toDisplay: (value: number) => value,
    toCanonical: (next: number) => next,
  }
}

export function AlertFormSheet({
  visible,
  controlId,
  unit,
  editRule,
  batteryConfig,
  error,
  onRequestClose,
  onClosed,
  onSave,
}: AlertFormSheetProps) {
  const { distanceUnit, temperatureUnit } = useUserPreferences()
  const isEditing = editRule != null
  const dialConfig = useMemo(
    () => getAlertDialConfig(controlId, batteryConfig),
    [controlId, batteryConfig],
  )
  const { dialUnit, displayDecimals, toDisplay, toCanonical } = buildAlertDialAdapter(
    controlId,
    dialConfig,
    distanceUnit,
    temperatureUnit,
  )

  const singlePresets = useMemo(() => getPresetsForCategory('single'), [])
  const geigerPresets = useMemo(() => getPresetsForCategory('geiger'), [])
  const { sounds: library } = useMySounds().state
  const defaultSpec: AlertSpec =
    singlePresets.find((p) => p.uri === 'alert:warning')?.uri ?? 'alert:warning'
  const geigerDefaultSpec: AlertSpec = geigerPresets[0]?.uri ?? 'geiger:soft'

  const [tab, setTab] = useState<AlertTab>('single')
  const soundCategory = tab === 'geiger' ? 'geiger' : 'single'
  const [threshold, setThreshold] = useState(dialConfig.min)
  const [thresholdMax, setThresholdMax] = useState(dialConfig.max)
  const [spec, setSpec] = useState<AlertSpec>(defaultSpec)
  const [messageTemplate, setMessageTemplate] = useState(
    getDefaultMessageTemplate(controlId, batteryConfig),
  )
  const [repeatEverySeconds, setRepeatEverySeconds] = useState<number | null>(null)
  const [beepCount, setBeepCount] = useState(ALERT_BEEP_COUNT_DEFAULT)
  const [severity, setSeverity] = useState<AlertSeverity>(ALERT_SEVERITY_DEFAULT)
  const [messageTts, setMessageTts] = useState(false)
  const voiceKey = customVoiceKey(controlId, batteryConfig != null)
  const [prevVisible, setPrevVisible] = useState(visible)
  const saveAction = useAsyncAction()
  const saving = saveAction.pending

  if (visible && !prevVisible) {
    const defaults = editRule
      ? getEditFormDefaults(editRule, dialConfig, batteryConfig)
      : getNewFormDefaults(
          dialConfig,
          defaultSpec,
          geigerDefaultSpec,
          controlId,
          batteryConfig,
          distanceUnit,
          temperatureUnit,
        )
    setTab(defaults.tab)
    setThreshold(defaults.threshold)
    setThresholdMax(defaults.thresholdMax)
    setSpec(defaults.spec)
    setMessageTemplate(defaults.messageTemplate)
    setRepeatEverySeconds(defaults.repeatEverySeconds)
    setBeepCount(defaults.beepCount)
    setSeverity(defaults.severity)
    setMessageTts(defaults.messageTts)
  }
  if (visible !== prevVisible) {
    setPrevVisible(visible)
  }

  const handleTabSwitch = (next: AlertTab) => {
    setTab(next)
    if (next === 'message') {
      setMessageTemplate(getDefaultMessageTemplate(controlId, batteryConfig))
      setMessageTts(false)
    } else {
      setSpec(next === 'single' ? defaultSpec : geigerDefaultSpec)
    }
  }

  const validationError = (() => {
    if (!isEditing) return null
    if (tab === 'message' && (messageTts || voiceKey == null) && !messageTemplate.trim()) {
      return 'Enter the message this alert should speak.'
    }
    if (tab === 'geiger') {
      if (controlId === 'battery' && thresholdMax >= threshold)
        return 'Set the end of the battery range below the starting threshold.'
      if (controlId !== 'battery' && thresholdMax <= threshold)
        return 'Set the end of the range above the starting threshold.'
    }
    return null
  })()

  const save = async () => {
    if (validationError) return false
    const isRange = tab === 'geiger'
    return saveAction.run(
      () =>
        onSave({
          threshold,
          thresholdMax: isRange ? thresholdMax : null,
          spec:
            tab === 'message'
              ? messageSpec(messageTts, voiceKey, severity, messageTemplate)
              : tab === 'single'
                ? formatSlotAlertSound(beepCount, slotSoundPart(spec))
                : spec,
          repeatEverySeconds: isRange ? null : repeatEverySeconds,
        }),
      (cause) => errorMessage(cause, 'Could not save the alert. Try again.'),
    )
  }
  const finishEditing = async () => {
    if (!editRule) return !saving
    const initial = getEditFormDefaults(editRule, dialConfig, batteryConfig)
    const fields = {
      tab,
      threshold,
      thresholdMax,
      spec,
      messageTemplate,
      repeatEverySeconds,
      beepCount,
      severity,
      messageTts,
    }
    const changed = (Object.keys(fields) as (keyof typeof fields)[]).some(
      (key) => fields[key] !== initial[key],
    )
    return !changed || (await save())
  }

  return (
    <EdgeDrawer
      visible={visible}
      title={isEditing ? 'Edit Alert' : 'Add Alert'}
      icon={tab === 'geiger' ? RadioactiveIcon : tab === 'message' ? ChatTextIcon : WaveformIcon}
      onRequestClose={onRequestClose}
      onClosed={() => {
        saveAction.clearError()
        onClosed()
      }}
      beforeClose={finishEditing}
    >
      <View pointerEvents={saving ? 'none' : 'auto'} style={styles.fields}>
        <AlertTypeTabs tab={tab} onSelect={handleTabSwitch} />

        <SettingsCard>
          <View style={styles.cardField}>
            <Text style={styles.fieldLabel}>THRESHOLD</Text>
            <TuneDial
              key={`${distanceUnit}-${temperatureUnit}`}
              value={toDisplay(threshold)}
              previousValue={editRule ? toDisplay(editRule.threshold) : undefined}
              min={toDisplay(dialConfig.min)}
              max={toDisplay(dialConfig.max)}
              step={dialConfig.step}
              unit={dialUnit}
              displayDecimals={displayDecimals}
              indicatorGlow={tab === 'geiger' ? 'right' : undefined}
              valueChangeMode="commit"
              onValueChange={(next) => setThreshold(toCanonical(next, threshold))}
            />
          </View>

          {tab === 'geiger' && (
            <View style={styles.cardField}>
              <Text style={styles.fieldLabel}>THRESHOLD MAX</Text>
              <TuneDial
                key={`${distanceUnit}-${temperatureUnit}`}
                value={toDisplay(thresholdMax)}
                previousValue={
                  editRule?.thresholdMax != null ? toDisplay(editRule.thresholdMax) : undefined
                }
                min={toDisplay(dialConfig.min)}
                max={toDisplay(dialConfig.max)}
                step={dialConfig.step}
                unit={dialUnit}
                displayDecimals={displayDecimals}
                indicatorGlow="left"
                valueChangeMode="commit"
                onValueChange={(next) => setThresholdMax(toCanonical(next, thresholdMax))}
              />
            </View>
          )}

          {tab !== 'geiger' && (
            <View style={styles.cardField}>
              <RepeatField value={repeatEverySeconds} onChange={setRepeatEverySeconds} />
            </View>
          )}

          {tab === 'message' ? (
            <View style={styles.cardField}>
              <AlertMessageField
                severity={severity}
                onChangeSeverity={setSeverity}
                voiceKey={voiceKey}
                tts={messageTts}
                onChangeTts={setMessageTts}
                controlId={controlId}
                unit={unit}
                threshold={threshold}
                dialConfig={dialConfig}
                batteryConfig={batteryConfig}
                messageTemplate={messageTemplate}
                onChangeTemplate={setMessageTemplate}
              />
            </View>
          ) : (
            <View style={styles.cardField}>
              <SoundPicker
                presets={getPresetsForCategory(soundCategory)}
                mySounds={mySoundOptions(soundCategory, library)}
                selected={spec}
                onSelect={setSpec}
              />
            </View>
          )}

          {tab === 'single' && (
            <View style={styles.cardField}>
              <Text style={styles.fieldLabel}>REPEAT SOUND</Text>
              <Stepper
                value={beepCount}
                min={ALERT_BEEP_COUNT_RANGE.min}
                max={ALERT_BEEP_COUNT_RANGE.max}
                onChange={setBeepCount}
                style={styles.beepStepper}
              />
            </View>
          )}
        </SettingsCard>

        <InlineError message={validationError ?? error ?? saveAction.error} />

        <View style={styles.actions}>
          <Button
            label={isEditing ? 'Discard changes' : 'Cancel'}
            variant="secondary"
            onPress={onRequestClose}
            style={styles.actionButton}
          />
          {!isEditing && (
            <Button
              label="Add alert"
              testID="alert-form-add"
              icon={PlusIcon}
              variant="accent"
              onPress={async () => {
                if (await save()) onRequestClose()
              }}
              loading={saving}
              style={styles.actionButton}
            />
          )}
        </View>
      </View>
    </EdgeDrawer>
  )
}

const styles = StyleSheet.create({
  fields: { gap: 8 },
  cardField: {
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  fieldLabel: {
    color: theme.neutral.textMuted,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.5,
  },
  beepStepper: {
    alignSelf: 'center',
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
    marginTop: 4,
  },
  actionButton: {
    minWidth: 128,
  },
})
