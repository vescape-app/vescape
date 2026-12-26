import { StyleSheet, View } from 'react-native'
import { Page } from '@/components/base/Page'
import { Text } from '@/components/base/Text'
import { useMemo, useState } from 'react'

import { DateField } from '@/components/forms/DateField'
import { Dropdown, useTriggerRef } from '@/components/forms/Dropdown'
import { IconHero } from '@/components/settings/IconHero'
import { Input } from '@/components/forms/Input'
import { SearchInput } from '@/components/forms/SearchInput'
import { Select, type SelectOption } from '@/components/forms/Select'
import { RangeSlider, Slider } from '@/components/forms/Slider'
import { SoundPicker } from '@/components/forms/SoundPicker'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { OpenButton } from '@/components/dev/ShowcaseControls'

import { theme } from '@/constants/theme'
import type { AlertSound } from 'vescape-core'
import { SHOWCASE_ICONS } from '@/screens/showcase/showcaseIcons'

function SelectShowcase() {
  const options: SelectOption[] = useMemo(
    () => [
      { label: 'Speed', value: 'speed' },
      { label: 'Duty cycle', value: 'duty' },
      { label: 'Current', value: 'current' },
      { label: 'Temperature', value: 'temperature' },
    ],
    [],
  )
  const [value, setValue] = useState('speed')

  return (
    <ShowcaseCard name="Select">
      <Select options={options} value={value} onChange={setValue} placeholder="Choose metric…" />
    </ShowcaseCard>
  )
}

function DateFieldShowcase() {
  const [date, setDate] = useState(() => new Date())
  return (
    <ShowcaseCard name="DateField">
      <DateField label="From" value={date} maximumDate={new Date()} onChange={setDate} />
    </ShowcaseCard>
  )
}

function InputShowcase() {
  const [text, setText] = useState('')
  return (
    <ShowcaseCard name="Input">
      <Input value={text} onChangeText={setText} placeholder="Type something…" />
    </ShowcaseCard>
  )
}

function SearchInputShowcase() {
  const [query, setQuery] = useState('')
  return (
    <ShowcaseCard name="SearchInput">
      <SearchInput value={query} onChangeText={setQuery} />
      <SearchInput
        editable={false}
        value=""
        onChangeText={() => {}}
        placeholder="Find riders by nick"
      />
      <SearchInput value="Footpad" onChangeText={() => {}} accessibilityLabel="Filled search" />
    </ShowcaseCard>
  )
}

function TextareaShowcase() {
  const [text, setText] = useState('')
  return (
    <ShowcaseCard name="Textarea (Input multiline)">
      <Input
        value={text}
        onChangeText={setText}
        placeholder="Multi-line text…"
        multiline
        numberOfLines={3}
        textAlignVertical="top"
        style={{ minHeight: 84, paddingTop: 12 }}
      />
    </ShowcaseCard>
  )
}

function DropdownShowcase() {
  const [visible, setVisible] = useState(false)
  const triggerRef = useTriggerRef()

  return (
    <ShowcaseCard
      name="Dropdown"
      controls={<OpenButton label="Open Dropdown" onPress={() => setVisible(true)} />}
    >
      <View ref={triggerRef} style={{ alignSelf: 'center' }}>
        <Text variant="hint" tone="dim" style={styles.previewHint}>
          Tap &quot;Open Dropdown&quot; below
        </Text>
      </View>
      <Dropdown
        visible={visible}
        triggerRef={triggerRef}
        onClose={() => setVisible(false)}
        minWidth={180}
      >
        <View style={{ padding: 12, gap: 8 }}>
          <Text variant="detail" weight="700" style={styles.dropdownItem}>
            Profile
          </Text>
          <Text variant="detail" weight="700" style={styles.dropdownItem}>
            Settings
          </Text>
          <Text
            variant="detail"
            weight="700"
            style={[styles.dropdownItem, { color: theme.status.error.color }]}
          >
            Logout
          </Text>
        </View>
      </Dropdown>
    </ShowcaseCard>
  )
}

function SoundPickerShowcase() {
  const mockPresets: AlertSound[] = useMemo(
    () => [
      { name: 'Chime', uri: 'chime', category: 'single' },
      { name: 'Alert', uri: 'alert', category: 'single' },
      { name: 'Beep', uri: 'beep', category: 'geiger' },
      { name: 'Pulse', uri: 'pulse', category: 'geiger' },
    ],
    [],
  )
  const mockMySounds = useMemo<AlertSound[]>(
    () =>
      ['Horn', 'Air raid siren', 'Bell', 'Duck'].map((name, index) => ({
        name,
        uri: `alert:my:${index}`,
        category: 'single',
      })),
    [],
  )
  const [selected, setSelected] = useState('chime')

  return (
    <ShowcaseCard name="SoundPicker">
      <SoundPicker
        presets={mockPresets}
        mySounds={mockMySounds}
        selected={selected}
        onSelect={setSelected}
      />
    </ShowcaseCard>
  )
}

function SliderShowcase() {
  const [volume, setVolume] = useState(40)
  const [low, setLow] = useState(10)
  const [high, setHigh] = useState(35)
  return (
    <ShowcaseCard name="Slider & RangeSlider">
      <View style={styles.sliderShowcase}>
        <Text variant="hint" tone="secondary" weight="600">{`Single slider: ${volume}%`}</Text>
        <Slider
          value={volume}
          min={10}
          max={90}
          step={5}
          accent={theme.settingsIcon.sounds}
          onChange={setVolume}
        />
        <Text
          variant="hint"
          tone="secondary"
          weight="600"
        >{`Range slider: ${low} – ${high} km/h`}</Text>
        <RangeSlider
          low={low}
          high={high}
          min={0}
          max={50}
          step={1}
          minGap={2}
          accent={theme.palette.sky.color}
          onChange={(nextLow, nextHigh) => {
            setLow(nextLow)
            setHigh(nextHigh)
          }}
        />
        <Text variant="hint" tone="secondary" weight="600">
          Disabled
        </Text>
        <Slider value={60} min={0} max={100} disabled onChange={() => {}} />
      </View>
    </ShowcaseCard>
  )
}

export default function FormsPage() {
  return (
    <Page>
      <IconHero
        icons={SHOWCASE_ICONS.forms}
        description="Select, Dropdown, Input, SearchInput, DateField, Slider, SoundPicker."
      />
      <InputShowcase />
      <SearchInputShowcase />
      <DateFieldShowcase />
      <TextareaShowcase />
      <SelectShowcase />
      <DropdownShowcase />
      <SliderShowcase />
      <SoundPickerShowcase />
    </Page>
  )
}

const styles = StyleSheet.create({
  sliderShowcase: { gap: 8 },
  previewHint: { fontStyle: 'italic' },
  dropdownItem: { paddingVertical: 4 },
})
