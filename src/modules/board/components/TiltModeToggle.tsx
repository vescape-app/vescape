import { JoystickIcon, PathIcon, TimerIcon } from 'phosphor-react-native'

import { SegmentedToggle } from '@/components/controls/SegmentedToggle'
import { theme } from '@/constants/theme'
import { useTiltModeStore, type TiltMode } from '@/modules/board/store/tiltModeStore'

const MODES: { value: TiltMode; label: string; icon: typeof JoystickIcon }[] = [
  { value: 'joystick', label: 'Joystick', icon: JoystickIcon },
  { value: 'distance', label: 'Return over distance', icon: PathIcon },
  { value: 'time', label: 'Return over time', icon: TimerIcon },
]

export function TiltModeToggle() {
  const mode = useTiltModeStore((state) => state.mode)
  const setMode = useTiltModeStore((state) => state.setMode)
  return (
    <SegmentedToggle
      options={MODES}
      value={mode}
      onChange={setMode}
      accent={theme.palette.sky.color}
      testID="tilt-mode-toggle"
    />
  )
}
