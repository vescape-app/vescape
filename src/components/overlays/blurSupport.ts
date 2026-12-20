import { Platform } from 'react-native'

export const BLUR_SUPPORTED =
  Platform.OS === 'ios' || (Platform.OS === 'android' && Number(Platform.Version) >= 31)

export const ANDROID_BLUR_METHOD = 'dimezisBlurViewSdk31Plus' as const
