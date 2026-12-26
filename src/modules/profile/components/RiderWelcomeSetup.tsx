import {
  ArrowRightIcon,
  GlobeHemisphereWestIcon,
  HandWavingIcon,
  SparkleIcon,
} from 'phosphor-react-native'
import { useEffect, useState } from 'react'
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native'
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/base/Button'
import type { TrioIcons } from '@/components/base/IconTrio'
import { Text } from '@/components/base/Text'
import { Input } from '@/components/forms/Input'
import { IconHero } from '@/components/settings/IconHero'
import { theme } from '@/constants/theme'
import { CountryPicker } from '@/modules/profile/components/CountryPicker'
import { useSuggestedCountry } from '@/modules/profile/hooks/useSuggestedCountry'
import { submitWelcomeProfile } from '@/modules/profile/lib/authFlow'
import { NICK_MAX_LENGTH } from '@/modules/profile/lib/riderProfile'
import { useRiderProfileStore } from '@/modules/profile/store/riderProfileStore'

const WELCOME_ICONS: TrioIcons = [
  { icon: GlobeHemisphereWestIcon, accent: 'sky' },
  { icon: HandWavingIcon, accent: 'cyan' },
  { icon: SparkleIcon, accent: 'green' },
]

const HERO_SPRING = { damping: 16, stiffness: 180, mass: 0.9 }
const FORM_TIMING = { duration: 280, easing: Easing.out(Easing.cubic) }

export function RiderWelcomeSetup({ onComplete }: { onComplete: () => void }) {
  const insets = useSafeAreaInsets()
  const reducedMotion = useReducedMotion()
  const save = useRiderProfileStore((s) => s.save)
  const [nick, setNick] = useState('')
  const [nationality, setNationality] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { markPicked } = useSuggestedCountry(true, setNationality)

  const heroOpacity = useSharedValue(reducedMotion ? 1 : 0)
  const heroOffset = useSharedValue(reducedMotion ? 0 : 18)
  const heroScale = useSharedValue(reducedMotion ? 1 : 0.92)
  const formOpacity = useSharedValue(reducedMotion ? 1 : 0)
  const formOffset = useSharedValue(reducedMotion ? 0 : 14)

  useEffect(() => {
    if (reducedMotion) {
      heroOpacity.set(1)
      heroOffset.set(0)
      heroScale.set(1)
      formOpacity.set(1)
      formOffset.set(0)
      return
    }
    heroOpacity.set(withTiming(1, { duration: 240, easing: Easing.out(Easing.cubic) }))
    heroOffset.set(withSpring(0, HERO_SPRING))
    heroScale.set(withSpring(1, HERO_SPRING))
    formOpacity.set(withDelay(90, withTiming(1, FORM_TIMING)))
    formOffset.set(withDelay(90, withTiming(0, FORM_TIMING)))
  }, [formOffset, formOpacity, heroOffset, heroOpacity, heroScale, reducedMotion])

  const heroStyle = useAnimatedStyle(() => ({
    opacity: heroOpacity.value,
    transform: [{ translateY: heroOffset.value }, { scale: heroScale.value }],
  }))

  const formStyle = useAnimatedStyle(() => ({
    opacity: formOpacity.value,
    transform: [{ translateY: formOffset.value }],
  }))

  const handleSubmit = async () => {
    if (saving) return
    setSaving(true)
    setError(null)
    const result = await submitWelcomeProfile(nick, nationality, save)
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    onComplete()
  }

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView
        style={styles.flex}
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: Math.max(insets.top + 36, 48),
            paddingBottom: Math.max(insets.bottom + 24, 32),
          },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <Animated.View style={[styles.hero, heroStyle]}>
          <IconHero
            icons={WELCOME_ICONS}
            title="Welcome to Vescape"
            description="Pick a nick so other riders know who you are. Country is optional."
          />
        </Animated.View>

        <Animated.View style={[styles.form, formStyle]}>
          <View style={styles.field}>
            <Text style={styles.label}>Nick</Text>
            <Input
              value={nick}
              onChangeText={(value) => {
                setNick(value)
                setError(null)
              }}
              placeholder="e.g. kuba_rides"
              maxLength={NICK_MAX_LENGTH}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              accessibilityLabel="Nick"
              editable={!saving}
            />
            {error ? <Text style={styles.error}>{error}</Text> : null}
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>Country (optional)</Text>
            <CountryPicker
              value={nationality}
              onChange={(code) => {
                markPicked()
                setNationality(code)
                setError(null)
              }}
            />
          </View>

          <Button
            label="Save & continue"
            variant="accent"
            size="lg"
            icon={ArrowRightIcon}
            iconPosition="right"
            loading={saving}
            onPress={handleSubmit}
            style={styles.submit}
          />
        </Animated.View>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  hero: {
    alignItems: 'center',
  },
  form: {
    width: '100%',
    maxWidth: 420,
    alignSelf: 'center',
    gap: 16,
  },
  field: {
    gap: 8,
  },
  label: {
    color: theme.neutral.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  error: {
    color: theme.status.error.text,
    fontSize: 12,
    lineHeight: 17,
  },
  submit: {
    marginTop: 8,
  },
})
