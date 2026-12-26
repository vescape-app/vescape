import * as Haptics from 'expo-haptics'
import { VibrateIcon } from 'phosphor-react-native'
import { Platform, StyleSheet, View } from 'react-native'

import { Button } from '@/components/base/Button'
import { Card } from '@/components/base/Card'
import { ListRow } from '@/components/base/ListRow'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme } from '@/constants/theme'

const androidHaptics = Object.values(Haptics.AndroidHaptics).map((type) => ({
  label: type
    .split('-')
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(' '),
  type,
}))

export function HapticsProbe() {
  return (
    <>
      <SettingsSectionTitle>Haptics</SettingsSectionTitle>
      <Card>
        <ListRow
          icon={VibrateIcon}
          iconColor={theme.palette.sky.color}
          label="Android haptics"
          hint={
            Platform.OS === 'android'
              ? 'Native performHapticFeedback constants'
              : 'Only available on Android'
          }
        />
        {Platform.OS === 'android' ? (
          <View style={styles.grid}>
            {androidHaptics.map((haptic) => (
              <Button
                key={haptic.type}
                label={haptic.label}
                size="sm"
                variant="secondary"
                onPress={() => void Haptics.performAndroidHapticsAsync(haptic.type)}
              />
            ))}
          </View>
        ) : null}
      </Card>
    </>
  )
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.space.sm,
    padding: 14,
    paddingTop: 0,
  },
})
