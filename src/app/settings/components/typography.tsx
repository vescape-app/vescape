import { StyleSheet, View } from 'react-native'

import { Card } from '@/components/base/Card'
import { Page } from '@/components/base/Page'
import { IconHero } from '@/components/settings/IconHero'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { Text } from '@/components/base/Text'
import { SurfaceProvider } from '@/components/controls/surface'
import type { TextTone } from '@/constants/surfaceColors'
import { theme } from '@/constants/theme'
import { textVariants, type TextVariant } from '@/constants/typography'
import { SHOWCASE_ICONS } from '@/screens/showcase/showcaseIcons'

const VARIANTS = Object.keys(textVariants) as TextVariant[]

const TONES: TextTone[] = [
  'primary',
  'secondary',
  'muted',
  'dim',
  'info',
  'success',
  'caution',
  'warning',
  'error',
  'sky',
]

const WEIGHTS = [
  { label: '400', sample: 'The quick brown fox', weight: '400' },
  { label: '500', sample: 'The quick brown fox', weight: '500' },
  { label: '600', sample: 'The quick brown fox', weight: '600' },
  { label: '700', sample: 'The quick brown fox', weight: '700' },
  { label: '800', sample: 'The quick brown fox', weight: '800' },
] as const

const TABULAR_ROWS = ['12.345', '6.789', '123.0']

export default function TypographyComponentsPage() {
  return (
    <Page>
      <IconHero
        icons={SHOWCASE_ICONS.typography}
        description="Raleway across every UI text role. Weights, tokens, and tabular-nums sanity check."
      />

      <ShowcaseCard name="Typography roles">
        <View style={styles.col}>
          {VARIANTS.map((variant) => (
            <View key={variant} style={styles.roleRow}>
              <Text variant="hint" tone="secondary">
                {variant}
              </Text>
              <Text variant={variant}>Board name</Text>
            </View>
          ))}
        </View>
      </ShowcaseCard>

      <ShowcaseCard name="Text tones">
        <View style={styles.surfaces}>
          {(['neutral', 'control'] as const).map((surface) => (
            <SurfaceProvider key={surface} surface={surface}>
              <Card
                style={[
                  styles.surface,
                  surface === 'control' && { backgroundColor: theme.control.background },
                ]}
              >
                {TONES.map((tone) => (
                  <Text key={tone} variant="detail" tone={tone}>
                    {tone}
                  </Text>
                ))}
              </Card>
            </SurfaceProvider>
          ))}
        </View>
      </ShowcaseCard>

      <ShowcaseCard name="Font weights">
        <View style={styles.col}>
          {WEIGHTS.map((w) => (
            <View key={w.label} style={styles.weightRow}>
              <Text variant="hint" tone="muted" weight="600" style={styles.weightLabel}>
                {w.label}
              </Text>
              <Text variant="heading" weight={w.weight}>
                {w.sample}
              </Text>
            </View>
          ))}
        </View>
      </ShowcaseCard>

      <ShowcaseCard name="Tabular nums">
        <View style={styles.col}>
          {TABULAR_ROWS.map((row) => (
            <Text key={row} variant="title" style={{ fontVariant: ['tabular-nums'] }}>
              {row}
            </Text>
          ))}
        </View>
        <Text variant="hint" tone="muted">
          Raleway UI font with fontVariant tabular-nums.
        </Text>
      </ShowcaseCard>

      <ShowcaseCard name="Monospace">
        <View style={styles.col}>
          <Text variant="body" mono>
            event_log: boot ok
          </Text>
          <Text variant="body" mono>
            imu: 0.0123 0.0045 1.0
          </Text>
        </View>
        <Text variant="hint" tone="muted">
          The mono prop uses JetBrains Mono in the resolved weight.
        </Text>
      </ShowcaseCard>
    </Page>
  )
}

const styles = StyleSheet.create({
  col: { gap: theme.space.sm },
  roleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  surfaces: { flexDirection: 'row', gap: theme.space.sm },
  surface: { flex: 1, padding: theme.space.md, gap: theme.space.xs },
  weightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.md,
  },
  weightLabel: { width: 36 },
})
