import type { TrioIcons } from '@/components/base/IconTrio'
import { PageScrollView } from '@/components/base/PageScrollView'
import { StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { router } from 'expo-router'
import {
  EngineIcon,
  ListIcon,
  MapPinIcon,
  NavigationArrowIcon,
  WarningDiamondIcon,
} from 'phosphor-react-native'

import { routes } from '@/navigation/routes'
import { theme } from '@/constants/theme'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { Switch } from '@/components/controls/Switch'
import { IconHero } from '@/components/settings/IconHero'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'

const DIAGNOSTICS_ICONS: TrioIcons = [
  { icon: WarningDiamondIcon, accent: 'yellow' },
  { icon: EngineIcon, accent: 'orange' },
  { icon: MapPinIcon, accent: 'green' },
]

export default function DiagnosticsSettingsScreen() {
  const boardWarningsEnabled = useSettingsStore((s) => s.boardWarningsEnabled)
  const vescFaultCollectionEnabled = useSettingsStore((s) => s.vescFaultCollectionEnabled)
  const showHistoryMapMarkers = useSettingsStore((s) => s.showHistoryMapMarkers)
  const set = useSettingsStore((s) => s.set)

  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icons={DIAGNOSTICS_ICONS}
          description="Board health checks that watch telemetry and flag problems while you ride, plus live GPS and heading evidence."
        />

        <SettingsCard>
          <SettingsRow
            focusId="board-warnings"
            icon={EngineIcon}
            iconColor={theme.status.warning.color}
            label="Board warnings"
            hint="Master switch. Off stops all detection and hides warnings"
            right={
              <Switch
                value={boardWarningsEnabled}
                onValueChange={(v) => void set('boardWarningsEnabled', v)}
              />
            }
          />
          <SettingsRow
            focusId="vesc-fault-collection"
            icon={WarningDiamondIcon}
            iconColor={theme.status.caution.color}
            label="VESC fault collection"
            hint="Record live Refloat faults. Controller log loads when the fault drawer opens"
            right={
              <Switch
                value={vescFaultCollectionEnabled}
                onValueChange={(v) => void set('vescFaultCollectionEnabled', v)}
              />
            }
          />
          <SettingsRow
            focusId="ride-markers-on-map"
            icon={MapPinIcon}
            iconColor={theme.palette.green.color}
            label="Ride markers on map"
            hint="Show pause, connection, error, and gap markers on history routes"
            right={
              <Switch
                value={showHistoryMapMarkers}
                onValueChange={(v) => void set('showHistoryMapMarkers', v)}
              />
            }
          />
          <SettingsRow
            icon={ListIcon}
            iconColor={theme.palette.cyan.color}
            label="Event log"
            hint="Browse locally persisted diagnostic events"
            onPress={() => router.push(routes.settingsDiagnosticEvents)}
          />
          <SettingsRow
            icon={NavigationArrowIcon}
            iconColor={theme.palette.sky.color}
            label="Navigation diagnostics"
            hint="Live map heading, GPS, and fallback evidence"
            onPress={() => router.push(routes.settingsNavigationDiagnostic)}
          />
        </SettingsCard>
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.neutral.bg,
  },
  content: {
    padding: 16,
    gap: 8,
  },
})
