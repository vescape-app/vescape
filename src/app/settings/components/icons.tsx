import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Stack } from 'expo-router'
import {
  BluetoothSlashIcon,
  DeviceMobileIcon,
  type Icon,
  type IconWeight,
} from 'phosphor-react-native'

import { PageScrollView } from '@/components/base/PageScrollView'
import { Text } from '@/components/base/Text'
import { TransferRoute } from '@/components/base/TransferRoute'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow, ToggleRow } from '@/components/dev/ShowcaseControls'
import { ElectricSkateboardIcon } from '@/components/icons/ElectricSkateboardIcon'
import { EucIcon } from '@/components/icons/EucIcon'
import { MiniBikeIcon } from '@/components/icons/MiniBikeIcon'
import { OnewheelIcon } from '@/components/icons/OnewheelIcon'
import { IconHero } from '@/components/settings/IconHero'
import { theme } from '@/constants/theme'

const WEIGHTS: IconWeight[] = ['thin', 'light', 'regular', 'bold', 'fill', 'duotone']

function IconSamples({ icon: Glyph }: { icon: Icon }) {
  const [size, setSize] = useState('40')
  const [accent, setAccent] = useState(false)
  const color = accent ? theme.palette.sky.color : theme.neutral.textPrimary

  return (
    <View style={styles.samples}>
      <View style={styles.grid}>
        {WEIGHTS.map((weight) => (
          <View key={weight} style={styles.sample}>
            <Glyph weight={weight} color={color} size={Number(size)} />
            <Text style={styles.label}>{weight}</Text>
          </View>
        ))}
      </View>
      <ChipRow
        label="Size"
        options={['16', '20', '24', '28', '40', '64']}
        selected={size}
        onSelect={setSize}
      />
      <ToggleRow label="Accent color" value={accent} onToggle={setAccent} />
    </View>
  )
}

export default function IconsPage() {
  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <Stack.Screen options={{ title: 'Icons' }} />
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icon={OnewheelIcon}
          iconColor={theme.palette.sky.color}
          iconWeight="duotone"
          description="Custom Vescape icons in all six Phosphor weights."
        />
        <ShowcaseCard name="OnewheelIcon">
          <IconSamples icon={OnewheelIcon} />
          <TransferRoute
            from={DeviceMobileIcon}
            to={OnewheelIcon}
            toSize={40}
            icon={BluetoothSlashIcon}
            tone={theme.palette.sky}
            link="broken"
            status="Not connected"
            detail="Connect to edit"
            toLit={false}
          />
        </ShowcaseCard>
        <ShowcaseCard name="EucIcon">
          <IconSamples icon={EucIcon} />
        </ShowcaseCard>
        <ShowcaseCard name="MiniBikeIcon">
          <IconSamples icon={MiniBikeIcon} />
        </ShowcaseCard>
        <ShowcaseCard name="ElectricSkateboardIcon">
          <IconSamples icon={ElectricSkateboardIcon} />
        </ShowcaseCard>
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.neutral.bg },
  content: { padding: 12, gap: 12, paddingBottom: 40 },
  samples: { gap: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 16, paddingVertical: 12 },
  sample: { width: '33.33%', alignItems: 'center', gap: 6 },
  label: { fontSize: 12, color: theme.neutral.textSecondary },
})
