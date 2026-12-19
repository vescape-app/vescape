import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { GaugeIcon } from 'phosphor-react-native'

import { Text } from '@/components/base/Text'
import { Switch } from '@/components/controls/Switch'
import { RangeSlider, Slider } from '@/components/forms/Slider'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { theme } from '@/constants/theme'
import { formatSpeedValue, speedUnit } from '@/helpers/units'
import { SpeedVolumeCurveChart } from '@/modules/settings/components/SpeedVolumeCurveChart'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'

export function SpeedScaledVolumeRow() {
  const distanceUnit = useSettingsStore((state) => state.distanceUnit)
  const enabled = useSettingsStore((state) => state.speedScaledVolumeEnabled)
  const minPercent = useSettingsStore((state) => state.speedScaledVolumeMinPercent)
  const minSpeedKmh = useSettingsStore((state) => state.speedScaledVolumeMinSpeedKmh)
  const maxSpeedKmh = useSettingsStore((state) => state.speedScaledVolumeMaxSpeedKmh)
  const set = useSettingsStore((state) => state.set)

  const [draftMinPercent, setDraftMinPercent] = useState(minPercent)
  const [draftMinSpeedKmh, setDraftMinSpeedKmh] = useState(minSpeedKmh)
  const [draftMaxSpeedKmh, setDraftMaxSpeedKmh] = useState(maxSpeedKmh)

  useEffect(() => setDraftMinPercent(minPercent), [minPercent])
  useEffect(() => setDraftMinSpeedKmh(minSpeedKmh), [minSpeedKmh])
  useEffect(() => setDraftMaxSpeedKmh(maxSpeedKmh), [maxSpeedKmh])

  return (
    <SettingsRow
      focusId="speed-scaled-volume"
      icon={GaugeIcon}
      iconColor={theme.settingsIcon.sounds}
      label="Scale volume with speed"
      right={
        <Switch
          value={enabled}
          onValueChange={(value) => void set('speedScaledVolumeEnabled', value)}
          testID="speed-scaled-volume-switch"
        />
      }
    >
      {enabled && (
        <View style={styles.panel}>
          <SpeedVolumeCurveChart
            minPercent={draftMinPercent}
            minSpeedKmh={draftMinSpeedKmh}
            maxSpeedKmh={draftMaxSpeedKmh}
            distanceUnit={distanceUnit}
            accent={theme.settingsIcon.sounds}
          />
          <View style={styles.sliderGroup}>
            <View style={styles.sliderHeader}>
              <Text style={styles.sliderLabel}>Minimum volume</Text>
              <Text style={styles.sliderValue}>{`${draftMinPercent}%`}</Text>
            </View>
            <Slider
              value={draftMinPercent}
              min={10}
              max={90}
              step={5}
              accent={theme.settingsIcon.sounds}
              accessibilityLabel="Minimum volume"
              testID="speed-scaled-volume-min-slider"
              onChange={setDraftMinPercent}
              onCommit={(next) =>
                void set('speedScaledVolumeMinPercent', next).catch(() =>
                  setDraftMinPercent(useSettingsStore.getState().speedScaledVolumeMinPercent),
                )
              }
            />
          </View>
          <View style={styles.sliderGroup}>
            <View style={styles.sliderHeader}>
              <Text style={styles.sliderLabel}>Speed range</Text>
              <Text style={styles.sliderValue}>
                {`${formatSpeedValue(draftMinSpeedKmh, distanceUnit, 0)} – ${formatSpeedValue(draftMaxSpeedKmh, distanceUnit, 0)} ${speedUnit(distanceUnit)}`}
              </Text>
            </View>
            <RangeSlider
              low={draftMinSpeedKmh}
              high={draftMaxSpeedKmh}
              min={0}
              max={50}
              step={1}
              minGap={2}
              accent={theme.settingsIcon.sounds}
              accessibilityLabel="Speed range"
              testID="speed-scaled-volume-range-slider"
              onChange={(lo, hi) => {
                setDraftMinSpeedKmh(lo)
                setDraftMaxSpeedKmh(hi)
              }}
              onCommit={(lo, hi) => {
                void Promise.all([
                  set('speedScaledVolumeMinSpeedKmh', lo),
                  set('speedScaledVolumeMaxSpeedKmh', hi),
                ]).catch(() => {
                  const s = useSettingsStore.getState()
                  setDraftMinSpeedKmh(s.speedScaledVolumeMinSpeedKmh)
                  setDraftMaxSpeedKmh(s.speedScaledVolumeMaxSpeedKmh)
                })
              }}
            />
          </View>
        </View>
      )}
    </SettingsRow>
  )
}

const styles = StyleSheet.create({
  panel: { marginHorizontal: 14, marginBottom: 16, gap: 14 },
  sliderGroup: { gap: 4 },
  sliderHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  sliderLabel: { color: theme.neutral.textSecondary, fontSize: 13, fontWeight: '600' },
  sliderValue: { color: theme.neutral.textPrimary, fontSize: 13, fontWeight: '700' },
})
