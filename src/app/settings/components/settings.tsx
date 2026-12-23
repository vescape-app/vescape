import { PageScrollView } from '@/components/base/PageScrollView'
import { StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useState } from 'react'
import {
  BellIcon,
  BookmarkSimpleIcon,
  BriefcaseIcon,
  GaugeIcon,
  GearSixIcon,
  HouseIcon,
  MoonIcon,
  PlusIcon,
  UserIcon,
  WifiHighIcon,
} from 'phosphor-react-native'

import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { Switch } from '@/components/controls/Switch'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { SegmentedToggle } from '@/components/controls/SegmentedToggle'
import { AccentProvider } from '@/components/controls/accent'
import { Slider } from '@/components/forms/Slider'
import { Stepper } from '@/components/forms/Stepper'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow } from '@/components/dev/ShowcaseControls'
import type { MaintenanceJobState } from 'vescape-core'
import { StorageCell } from '@/screens/main/overlays/SettingsSheet'
import { Button } from '@/components/base/Button'
import { FloatingAction } from '@/components/controls/FloatingAction'
import { IconHero } from '@/components/settings/IconHero'
import { IconTrio } from '@/components/base/IconTrio'
import { theme } from '@/constants/theme'
import { BoardTopSpeedDial } from '@/modules/alerts/components/BoardTopSpeedDial'
import { BoardTopSpeedRow } from '@/modules/alerts/components/BoardTopSpeedRow'
import {
  AutoStartCard,
  type AutoStartBoard,
  type AutoStartCardProps,
} from '@/modules/settings/components/AutoStartCard'
import { ReleaseActionPill } from '@/modules/release/components/ReleaseActionPill'
import { RidesSyncBanner } from '@/modules/profile/components/RidesSyncBanner'
import { SHOWCASE_ICONS } from '@/screens/showcase/showcaseIcons'

const ACCENT_OPTIONS: { value: 'pink' | 'teal' | 'orange'; label: string }[] = [
  { value: 'pink', label: 'Pink' },
  { value: 'teal', label: 'Teal' },
  { value: 'orange', label: 'Orange' },
]

const MOCK_BOARDS: AutoStartBoard[] = [
  { id: 'showcase-1', name: 'Blue Board', bleId: 'AA:BB:CC:11:22:33' },
  { id: 'showcase-2', name: 'Dirt Bike', bleId: 'AA:BB:CC:44:55:66' },
  { id: 'showcase-3', name: 'Pint X', bleId: 'AA:BB:CC:77:88:99' },
]

function useMockAutoStart(): AutoStartCardProps {
  const [enabled, setEnabled] = useState(true)
  const [armedBoardIds, setArmed] = useState<string[]>([MOCK_BOARDS[0].id])
  const [cooldownMinutes, setCooldown] = useState(60)

  return {
    enabled,
    boards: MOCK_BOARDS,
    armedBoardIds,
    cooldownMinutes,
    onToggle: setEnabled,
    onEnableBoard: (boardId) => setArmed((prev) => [...prev, boardId]),
    onDisableBoard: (boardId) => setArmed((prev) => prev.filter((id) => id !== boardId)),
    onCooldownChange: setCooldown,
  }
}

const STORAGE_JOB: MaintenanceJobState = {
  id: 'rideSummaries',
  status: 'running',
  done: 312,
  total: 780,
  lastRunAtMs: null,
  lastDurationMs: null,
  lastError: null,
}

function StorageCellShowcase() {
  const [mode, setMode] = useState('running')
  const progress =
    mode === 'running' || mode === 'counting'
      ? {
          job: STORAGE_JOB,
          fraction: mode === 'running' ? 0.4 : null,
          statusLine: 'Updating ride summaries · 40%',
        }
      : null
  return (
    <ShowcaseCard
      name="StorageCell"
      controls={
        <ChipRow
          label="state"
          options={['size', 'running', 'counting', 'failed']}
          selected={mode}
          onSelect={setMode}
        />
      }
    >
      <View style={{ flexDirection: 'row' }}>
        <StorageCell bytes={48_200_000} progress={progress} failed={mode === 'failed'} />
      </View>
    </ShowcaseCard>
  )
}

function RidesSyncBannerShowcase() {
  const [mode, setMode] = useState('idle')
  return (
    <ShowcaseCard
      name="RidesSyncBanner"
      controls={
        <ChipRow
          label="state"
          options={['idle', 'enabling', 'error']}
          selected={mode}
          onSelect={setMode}
        />
      }
    >
      <RidesSyncBanner
        enabling={mode === 'enabling'}
        error={
          mode === 'error' ? 'Could not turn on ride sync. Try again in Settings → Sync.' : null
        }
        onEnable={() => setMode('enabling')}
        onDismiss={() => setMode('idle')}
      />
    </ShowcaseCard>
  )
}

export default function SettingsPage() {
  const [darkMode, setDarkMode] = useState(true)
  const [notifications, setNotifications] = useState(false)
  const [threshold, setThreshold] = useState(1.8641135767120018)
  const [accentName, setAccentName] = useState(ACCENT_OPTIONS[0].value)
  const [boardTopSpeed, setBoardTopSpeed] = useState(50)
  const autoStart = useMockAutoStart()

  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <StorageCellShowcase />
        <RidesSyncBannerShowcase />
        <ShowcaseCard name="IconTrio + FloatingAction">
          <View style={styles.collection}>
            <IconTrio
              icons={[
                { icon: HouseIcon, accent: 'purple' },
                { icon: BookmarkSimpleIcon, accent: 'green' },
                { icon: BriefcaseIcon, accent: 'sky' },
              ]}
            />
            <FloatingAction>
              <Button
                label="Add place"
                icon={PlusIcon}
                size="lg"
                accent={theme.palette.green.color}
                onPress={() => {}}
              />
            </FloatingAction>
          </View>
        </ShowcaseCard>
        <ShowcaseCard name="AccentProvider">
          <SegmentedToggle
            fullWidth
            options={ACCENT_OPTIONS}
            value={accentName}
            onChange={setAccentName}
          />
          <AccentProvider accent={theme.palette[accentName].color}>
            <SettingsCard>
              <SettingsRow
                icon={GaugeIcon}
                label="One hue for the whole row"
                right={<Switch value={darkMode} onValueChange={setDarkMode} />}
              >
                <View style={styles.accentControls}>
                  <Slider value={boardTopSpeed} min={0} max={100} onChange={setBoardTopSpeed} />
                  <Stepper value={boardTopSpeed} min={0} max={100} onChange={setBoardTopSpeed} />
                </View>
              </SettingsRow>
            </SettingsCard>
          </AccentProvider>
        </ShowcaseCard>
        <ShowcaseCard name="Settings components">
          <IconHero
            icons={SHOWCASE_ICONS.settings}
            description="IconHero with an icon trio and centered description."
          >
            <ReleaseActionPill latestVersion="0.81.0" onPress={() => {}} />
            <ReleaseActionPill onPress={() => {}} />
          </IconHero>

          <SettingsSectionTitle icon={UserIcon}>Account</SettingsSectionTitle>
          <SettingsCard>
            <SettingsRow
              icon={UserIcon}
              label="Profile"
              hint="Edit your profile information"
              onPress={() => {}}
            />
            <SettingsRow
              icon={GearSixIcon}
              label="Preferences"
              hint="App settings and defaults"
              onPress={() => {}}
            />
          </SettingsCard>

          <SettingsSectionTitle>Appearance</SettingsSectionTitle>
          <SettingsCard>
            <SettingsRow
              icon={MoonIcon}
              iconWeight="fill"
              label="Dark mode"
              hint="Use dark theme throughout the app"
              right={<Switch value={darkMode} onValueChange={setDarkMode} />}
            />
          </SettingsCard>

          <SettingsSectionTitle>Ride stats</SettingsSectionTitle>
          <SettingsCard>
            <SettingsRow
              icon={GaugeIcon}
              label="Moving speed threshold"
              hint="Speeds below this are treated as stopped"
              right={
                <Stepper
                  value={threshold}
                  unit="mph"
                  formatValue={(value) => value.toFixed(1)}
                  min={0}
                  max={20}
                  onChange={(nextValue) => setThreshold(Math.min(20, Math.max(0, nextValue)))}
                />
              }
            />
          </SettingsCard>

          <SettingsSectionTitle>Notifications</SettingsSectionTitle>
          <SettingsCard>
            <SettingsRow
              icon={BellIcon}
              iconColor={theme.palette.amber.color}
              label="Push notifications"
              hint="Tinted row: the switch inherits the icon colour"
              right={<Switch value={notifications} onValueChange={setNotifications} />}
            />
            <SettingsRow
              icon={WifiHighIcon}
              label="Connection alerts"
              hint="Notify when board connects or disconnects"
              onPress={() => {}}
            />
          </SettingsCard>
        </ShowcaseCard>

        <ShowcaseCard name="Board top speed">
          <BoardTopSpeedDial value={boardTopSpeed} onChange={setBoardTopSpeed} />
          <SettingsCard>
            <BoardTopSpeedRow value={boardTopSpeed} onChange={setBoardTopSpeed} />
          </SettingsCard>
        </ShowcaseCard>

        <ShowcaseCard name="AutoStartCard">
          <AutoStartCard {...autoStart} />
        </ShowcaseCard>
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  accentControls: { paddingHorizontal: 14, paddingBottom: 14, gap: 12 },
  collection: { height: 260, paddingTop: 16 },
  container: { flex: 1, backgroundColor: theme.neutral.bg },
  content: { padding: 12, gap: 12, paddingBottom: 40 },
})
