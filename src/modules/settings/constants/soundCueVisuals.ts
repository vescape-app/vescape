import {
  BluetoothConnectedIcon,
  BluetoothSlashIcon,
  CheckCircleIcon,
  FlagCheckeredIcon,
  InfoIcon,
  SirenIcon,
  UserPlusIcon,
  UsersThreeIcon,
  WarningIcon,
  type Icon,
} from 'phosphor-react-native'
import type { PackSoundSlot } from 'vescape-core'

import { theme, type ThemeColor } from '@/constants/theme'

interface SoundCueVisual {
  icon: Icon
  color: ThemeColor
}

export const SOUND_CUE_VISUALS: Record<PackSoundSlot, SoundCueVisual> = {
  'cue.on': { icon: BluetoothConnectedIcon, color: theme.palette.sky.color },
  'cue.off': { icon: BluetoothSlashIcon, color: theme.neutral.textMuted },
  'cue.ride.end': { icon: FlagCheckeredIcon, color: theme.palette.purple.color },
  'cue.rideTogether.created': {
    icon: UsersThreeIcon,
    color: theme.palette.rideTogether.color,
  },
  'cue.rideTogether.joined': { icon: UserPlusIcon, color: theme.palette.blue.color },
  'severity.positive': { icon: CheckCircleIcon, color: theme.status.success.color },
  'severity.info': { icon: InfoIcon, color: theme.status.info.color },
  'severity.warning': { icon: WarningIcon, color: theme.status.warning.color },
  'severity.critical': { icon: SirenIcon, color: theme.status.error.color },
}
