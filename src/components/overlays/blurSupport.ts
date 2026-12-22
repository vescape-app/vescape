import { Platform } from 'react-native'

import { fixtureLowGraphics } from '@/config/fixtureSession'

export const BLUR_SUPPORTED =
  !fixtureLowGraphics &&
  (Platform.OS === 'ios' || (Platform.OS === 'android' && Number(Platform.Version) >= 31))

export const ANDROID_BLUR_METHOD = 'dimezisBlurViewSdk31Plus' as const
