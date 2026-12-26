import type { TrioIcons } from '@/components/base/IconTrio'
import { Page } from '@/components/base/Page'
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
import { IconHero } from '@/components/settings/IconHero'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'

const DIAGNOSTICS_ICONS: TrioIcons = [
  { icon: WarningDiamondIcon, accent: 'yellow' },
  { icon: EngineIcon, accent: 'orange' },
  { icon: MapPinIcon, accent: 'green' },
]

export function DiagnosticsSettingsScreen() {
  const boardWarningsEnabled = useSettingsStore((s) => s.boardWarningsEnabled)
  const vescFaultCollectionEnabled = useSettingsStore((s) => s.vescFaultCollectionEnabled)
  const showHistoryMapMarkers = useSettingsStore((s) => s.showHistoryMapMarkers)
  const set = useSettingsStore((s) => s.set)

  return (
    <Page padding="lg" gap="sm">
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
          control="switch"
          checked={boardWarningsEnabled}
          onPress={() => void set('boardWarningsEnabled', !boardWarningsEnabled)}
        />
        <SettingsRow
          focusId="vesc-fault-collection"
          icon={WarningDiamondIcon}
          iconColor={theme.status.caution.color}
          label="VESC fault collection"
          hint="Record live Refloat faults. Controller log loads when the fault drawer opens"
          control="switch"
          checked={vescFaultCollectionEnabled}
          onPress={() => void set('vescFaultCollectionEnabled', !vescFaultCollectionEnabled)}
        />
        <SettingsRow
          focusId="ride-markers-on-map"
          icon={MapPinIcon}
          iconColor={theme.palette.green.color}
          label="Ride markers on map"
          hint="Show pause, connection, error, and gap markers on history routes"
          control="switch"
          checked={showHistoryMapMarkers}
          onPress={() => void set('showHistoryMapMarkers', !showHistoryMapMarkers)}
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
    </Page>
  )
}
