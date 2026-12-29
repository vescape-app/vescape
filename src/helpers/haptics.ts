import * as Haptics from 'expo-haptics'
import { Platform, Vibration } from 'react-native'

const TRIPLE_PULSE_MS = 35
const TRIPLE_GAP_MS = 45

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

export function tripleHaptic() {
  if (Platform.OS === 'android') {
    Vibration.vibrate([
      0,
      TRIPLE_PULSE_MS,
      TRIPLE_GAP_MS,
      TRIPLE_PULSE_MS,
      TRIPLE_GAP_MS,
      TRIPLE_PULSE_MS,
    ])
    return
  }
  strongHaptic()
  for (const beat of [1, 2]) setTimeout(strongHaptic, beat * (TRIPLE_PULSE_MS + TRIPLE_GAP_MS))
}
