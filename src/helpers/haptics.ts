import * as Haptics from 'expo-haptics'
import { Platform, Vibration } from 'react-native'

const LONG_HAPTIC_MS = 250

export function pressHaptic() {
  if (Platform.OS === 'android') {
    void Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Virtual_Key)
  } else {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
  }
}

export function strongHaptic() {
  if (Platform.OS === 'android') {
    void Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Long_Press)
  } else {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy)
  }
}

export function longHaptic() {
  Vibration.vibrate(LONG_HAPTIC_MS)
}
