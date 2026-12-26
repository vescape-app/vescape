import type { ReactNode } from 'react'
import { ThemePicker } from '@/modules/settings/components/ThemePicker'
import { StyleSheet, View } from 'react-native'
import { GearSixIcon, TrashIcon } from 'phosphor-react-native'

import { Page } from '@/components/base/Page'
import { Button } from '@/components/base/Button'
import { IconButton } from '@/components/base/IconButton'
import { Text } from '@/components/base/Text'
import { SurfaceProvider } from '@/components/controls/surface'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import {
  useResolvedControlColors,
  useResolvedNeutralColors,
  useResolvedTelemetryColors,
  useThemeStore,
} from '@/hooks/useTheme'
import { IconHero } from '@/components/settings/IconHero'
import { SHOWCASE_ICONS } from '@/screens/showcase/showcaseIcons'

function Swatch({ name, color }: { name: string; color: string }) {
  const styles = useStyles()
  return (
    <View style={styles.swatchRow}>
      <View style={[styles.swatch, { backgroundColor: color }]} />
      <Text variant="hint" weight="600" style={styles.swatchName}>
        {name}
      </Text>
      <Text variant="micro" tone="muted" weight="400" style={styles.mono}>
        {color.toUpperCase()}
      </Text>
    </View>
  )
}

function ThemeSection({ name, children }: { name: string; children: ReactNode }) {
  const styles = useStyles()
  return (
    <View style={styles.section}>
      <Text variant="hint" tone="sky" weight="800" style={styles.mono}>
        {name}
      </Text>
      {children}
    </View>
  )
}

export default function ThemeShowcase() {
  const styles = useStyles()
  const appearance = useThemeStore((state) => state.resolvedTheme)
  const neutral = useResolvedNeutralColors()
  const control = useResolvedControlColors()
  const telemetry = useResolvedTelemetryColors()

  return (
    <Page>
      <IconHero
        icons={SHOWCASE_ICONS.theme}
        description={`Active appearance: ${appearance}. White is the content canvas; navy identifies interaction.`}
      />

      <ThemePicker />

      <ThemeSection name="Canvas and copy">
        <View style={styles.flatPreview}>
          <Text variant="heading">Primary content lives directly on the canvas.</Text>
          <Text variant="detail" tone="secondary">
            Secondary information stays readable without a card.
          </Text>
          <View style={styles.separator} />
          <Text variant="hint" tone="muted">
            Spacing and thin separators provide hierarchy.
          </Text>
        </View>
      </ThemeSection>

      <ThemeSection name="Interactive navy">
        <View style={[styles.controlPreview, { backgroundColor: control.background }]}>
          <SurfaceProvider surface="control">
            <GearSixIcon size={22} color={control.icon} weight="bold" />
            <View style={styles.controlCopy}>
              <Text variant="detail" weight="800">
                Interactive surface
              </Text>
              <Text variant="caption" tone="secondary">
                Tap, select or edit
              </Text>
            </View>
            <View style={[styles.controlDivider, { backgroundColor: control.divider }]} />
            <Text variant="detail" weight="800">
              Open
            </Text>
          </SurfaceProvider>
        </View>
      </ThemeSection>

      <ThemeSection name="Shared actions">
        <View style={styles.actionRow}>
          <IconButton icon={GearSixIcon} onPress={() => undefined} accessibilityLabel="Settings" />
          <IconButton
            icon={TrashIcon}
            destructive
            onPress={() => undefined}
            accessibilityLabel="Delete"
          />
          <Button label="Continue" onPress={() => undefined} />
          <Button label="Disabled" disabled onPress={() => undefined} />
        </View>
      </ThemeSection>

      <ThemeSection name="Telemetry on canvas">
        <View style={styles.telemetryGrid}>
          {Object.entries(telemetry).map(([name, color]) => (
            <Swatch key={name} name={name} color={color} />
          ))}
        </View>
      </ThemeSection>

      <ThemeSection name="Resolved tokens">
        <View style={styles.tokenColumns}>
          <View style={styles.tokenColumn}>
            <Text variant="detail" weight="800">
              Neutral
            </Text>
            {Object.entries(neutral).map(([name, color]) => (
              <Swatch key={name} name={name} color={color} />
            ))}
          </View>
          <View style={styles.tokenColumn}>
            <Text variant="detail" weight="800">
              Control
            </Text>
            {Object.entries(control).map(([name, color]) => (
              <Swatch key={name} name={name} color={color} />
            ))}
          </View>
        </View>
      </ThemeSection>
    </Page>
  )
}

const useStyles = createThemedStyles((t) => ({
  section: {
    gap: 10,
    paddingHorizontal: 2,
    paddingBottom: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.neutral.border,
  },
  mono: { fontFamily: 'monospace' },
  flatPreview: { gap: 8, paddingVertical: 6 },
  separator: { height: 1, backgroundColor: t.neutral.border },
  controlPreview: {
    minHeight: 58,
    borderRadius: 29,
    borderWidth: 1,
    borderColor: t.control.border,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  controlCopy: { flex: 1, gap: 2 },
  controlDivider: { width: 1, height: 26 },
  actionRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 },
  telemetryGrid: { gap: 6 },
  swatchRow: { minHeight: 28, flexDirection: 'row', alignItems: 'center', gap: 8 },
  swatch: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: t.neutral.border,
  },
  swatchName: { flex: 1 },
  tokenColumns: { gap: 16 },
  tokenColumn: { gap: 5 },
}))
