import { BatteryVerticalHighIcon, BatteryWarningVerticalIcon } from 'phosphor-react-native'
import type { ExternalBattery } from 'vescape-core'

import { SettingsRow } from '@/components/settings/SettingsRow'
import { theme } from '@/constants/theme'
import { summarizeBms } from '@/modules/battery/lib'
import { externalBatteryStatus } from '@/modules/battery/lib/externalBattery'

export interface ExternalBatteryRowProps {
  battery: ExternalBattery
  owner?: string
  onPress: () => void
}

export function ExternalBatteryRow({ battery, owner, onPress }: ExternalBatteryRowProps) {
  const live = battery.phase === 'live'
  const unavailable = battery.typeLabel === null || !battery.linked
  const summary =
    live && battery.reading
      ? summarizeBms({ cellVoltages: battery.reading.cellVoltages, balancing: [] })
      : null
  const facts = [
    externalBatteryStatus(battery).label,
    summary ? `${summary.voltageTotal.toFixed(1)} V · Δ ${summary.spread.toFixed(3)} V` : null,
    owner,
  ]

  return (
    <SettingsRow
      icon={unavailable ? BatteryWarningVerticalIcon : BatteryVerticalHighIcon}
      iconColor={
        unavailable
          ? theme.status.caution.color
          : live
            ? theme.settingsIcon.battery
            : theme.neutral.textMuted
      }
      label={battery.name}
      hint={facts.filter(Boolean).join(' · ')}
      onPress={onPress}
      testID={`external-battery-row-${battery.id}`}
    />
  )
}
