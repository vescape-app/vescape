import { useUserPreferences } from '@/hooks/useUserPreferences'
import { speedFromKmh, speedInputToKmh, speedUnit } from '@/helpers/units'
import { stepDelta } from '@/helpers/numberStep'
import { SpeedometerIcon } from 'phosphor-react-native'

import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { Stepper } from '@/components/forms/Stepper'
import { theme } from '@/constants/theme'

const BOARD_TOP_SPEED_MIN = 5
const BOARD_TOP_SPEED_MAX = 150

export function BoardTopSpeedRow({
  value,
  onChange,
}: {
  value: number
  onChange: (kmh: number) => void
}) {
  const { distanceUnit } = useUserPreferences()
  const setTopSpeed = (next: number) => {
    const clamped = speedInputToKmh(
      next,
      value,
      distanceUnit,
      BOARD_TOP_SPEED_MIN,
      BOARD_TOP_SPEED_MAX,
    )
    if (clamped === value) return
    onChange(clamped)
  }

  return (
    <SettingsRow
      icon={SpeedometerIcon}
      iconColor={theme.palette.orange.color}
      label="Board top speed"
      hint="Fastest you consider yourself capable of riding this board. Scales speed gauges and alerts"
      right={
        <Stepper
          value={speedFromKmh(value, distanceUnit)}
          formatValue={(v) => Number(v.toFixed(1)).toString()}
          unit={speedUnit(distanceUnit)}
          min={speedFromKmh(BOARD_TOP_SPEED_MIN, distanceUnit)}
          max={speedFromKmh(BOARD_TOP_SPEED_MAX, distanceUnit)}
          step={(v, direction) => stepDelta(v, direction, 5)}
          onChange={setTopSpeed}
        />
      }
    />
  )
}

export function BoardTopSpeedCard({
  value,
  onChange,
}: {
  value: number
  onChange: (kmh: number) => void
}) {
  return (
    <SettingsCard>
      <BoardTopSpeedRow value={value} onChange={onChange} />
    </SettingsCard>
  )
}
