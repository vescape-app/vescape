import { useCallback, useEffect, useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { PlayIcon, StopIcon } from 'phosphor-react-native'
import {
  getAlertSounds,
  previewAlertSound,
  startGeigerSimulation,
  stopGeigerSimulation,
} from 'vescape-core'

import { Button } from '@/components/base/Button'
import { Card } from '@/components/base/Card'
import { Text } from '@/components/base/Text'
import { SegmentedToggle } from '@/components/controls/SegmentedToggle'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme } from '@/constants/theme'
import { ProbeChip, probeStyles } from '@/screens/showcase/sounds/ProbeChip'
import { TuneDial } from '@/modules/tune/components/TuneDial'

type PlaybackMode = 'single' | 'geiger'

export function AlertSoundProbe() {
  const presets = useMemo(() => getAlertSounds(), [])
  const singlePresets = useMemo(
    () => presets.filter((preset) => preset.category === 'single'),
    [presets],
  )
  const geigerPresets = useMemo(
    () => presets.filter((preset) => preset.category === 'geiger'),
    [presets],
  )
  const [selectedUri, setSelectedUri] = useState<string>(singlePresets[0]?.uri ?? 'preset:beep')
  const [mode, setMode] = useState<PlaybackMode>('single')
  const [rangeDepth, setRangeDepth] = useState(0.5)
  const [geigerActive, setGeigerActive] = useState(false)

  const visiblePresets = mode === 'single' ? singlePresets : geigerPresets
  const selectedPreset = visiblePresets.find((p) => p.uri === selectedUri) ?? visiblePresets[0]

  useEffect(() => stopGeigerSimulation, [])

  const handlePlaySingle = useCallback(() => {
    previewAlertSound(selectedUri)
  }, [selectedUri])

  const handleStopGeiger = useCallback(() => {
    stopGeigerSimulation()
    setGeigerActive(false)
  }, [])

  const handleToggleGeiger = useCallback(() => {
    if (geigerActive) {
      handleStopGeiger()
      return
    }
    startGeigerSimulation(selectedUri, rangeDepth)
    setGeigerActive(true)
  }, [geigerActive, handleStopGeiger, rangeDepth, selectedUri])

  const handleRangeDepthChange = useCallback(
    (value: number) => {
      setRangeDepth(value)
      if (geigerActive) startGeigerSimulation(selectedUri, value)
    },
    [geigerActive, selectedUri],
  )

  const selectMode = useCallback(
    (next: PlaybackMode) => {
      if (geigerActive) handleStopGeiger()
      setMode(next)
      const nextPresets = next === 'single' ? singlePresets : geigerPresets
      setSelectedUri(nextPresets[0]?.uri ?? 'preset:beep')
    },
    [geigerActive, geigerPresets, handleStopGeiger, singlePresets],
  )

  return (
    <>
      <SettingsSectionTitle>Sound Preset</SettingsSectionTitle>
      <Card raised style={probeStyles.card}>
        <View style={probeStyles.chips}>
          {visiblePresets.map((preset) => (
            <ProbeChip
              key={preset.uri}
              label={preset.name}
              active={selectedUri === preset.uri}
              onPress={() => {
                if (geigerActive) handleStopGeiger()
                setSelectedUri(preset.uri)
              }}
            />
          ))}
        </View>
      </Card>

      <SettingsSectionTitle>Playback Mode</SettingsSectionTitle>
      <SegmentedToggle
        fullWidth
        options={[
          { value: 'single', label: 'Single Play' },
          { value: 'geiger', label: 'Geiger Simulation' },
        ]}
        value={mode}
        onChange={selectMode}
      />

      {mode === 'single' ? (
        <>
          <SettingsSectionTitle>Play</SettingsSectionTitle>
          <Card raised style={probeStyles.card}>
            <Button
              label={`Play ${selectedPreset?.name ?? selectedUri}`}
              icon={PlayIcon}
              size="lg"
              accent={theme.palette.sky.color}
              onPress={handlePlaySingle}
            />
          </Card>
        </>
      ) : (
        <>
          <SettingsSectionTitle>Geiger Simulation</SettingsSectionTitle>
          <Card raised style={probeStyles.card}>
            <View>
              <View style={styles.dialHeader}>
                <Text variant="detail" tone="secondary" weight="600">
                  Range Depth
                </Text>
                <Text variant="heading" tone="sky" style={styles.dialValue}>
                  {rangeDepth.toFixed(2)}
                </Text>
              </View>
              <TuneDial
                value={rangeDepth}
                min={0}
                max={1}
                step={0.01}
                onValueChange={handleRangeDepthChange}
              />
            </View>

            <Button
              label={geigerActive ? 'Stop' : 'Start Geiger'}
              icon={geigerActive ? StopIcon : PlayIcon}
              iconWeight="fill"
              size="lg"
              accent={geigerActive ? theme.palette.red.color : theme.palette.sky.color}
              onPress={handleToggleGeiger}
            />
          </Card>
        </>
      )}
    </>
  )
}

const styles = StyleSheet.create({
  dialHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  dialValue: {
    fontVariant: ['tabular-nums'],
  },
})
