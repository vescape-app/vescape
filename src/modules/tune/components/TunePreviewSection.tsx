import { type ReactNode, useState } from 'react'
import { useWindowDimensions, View } from 'react-native'
import { Canvas, LinearGradient, Rect, vec } from '@shopify/react-native-skia'
import { EyeIcon, QuestionIcon } from 'phosphor-react-native'
import { useSharedValue } from 'react-native-reanimated'
import { useHeaderHeight } from 'expo-router/build/react-navigation/elements'
import type { TuneProfileFieldValue } from 'vescape-core'

import { Card } from '@/components/base/Card'
import { PageScrollView } from '@/components/base/PageScrollView'
import { Switch } from '@/components/controls/Switch'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { InfoModal } from '@/components/modals/InfoModal'
import { FLOATING_ACTION_STATUS_CLEARANCE } from '@/components/controls/FloatingAction'
import { theme } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { TunePreview, TUNE_PREVIEW_DESCRIPTION } from '@/modules/tune/components/TunePreview'
import {
  TunePreviewScenarioControls,
  type HillsPresetId,
} from '@/modules/tune/components/TunePreviewScenarioControls'

const PREVIEW_PINNED_GRADIENT_HEIGHT = 210

interface TunePreviewSectionProps {
  fields: Record<string, TuneProfileFieldValue>
  active: boolean
  visible: boolean
  header: ReactNode
  children: ReactNode
  railId?: string
  railColorId?: string
}

export function TunePreviewSection({
  fields,
  active,
  visible,
  header,
  children,
  railId,
  railColorId,
}: TunePreviewSectionProps) {
  const styles = useStyles()
  const neutral = useResolvedNeutralColors()
  const headerHeight = useHeaderHeight()
  const { width } = useWindowDimensions()
  const pitchInputDegrees = useSharedValue(0)
  const pitchInputActive = useSharedValue(false)
  const previewSpeedKmh = useSharedValue(15)
  const groundToBoardAngleDegrees = useSharedValue(0)
  const previewGradientColor = neutral.bg
  const previewGradientColors = [
    theme.alpha(previewGradientColor, 1),
    theme.alpha(previewGradientColor, 0.75),
    theme.alpha(previewGradientColor, 0),
  ]
  const [hillsPreset, setHillsPreset] = useState<HillsPresetId>('flat')
  const [previewEnabled, setPreviewEnabled] = useState(false)
  const [hillHeightMeters, setHillHeightMeters] = useState(2.5)
  const [hillSpacingMeters, setHillSpacingMeters] = useState(30)
  const [previewPinnedHeight, setPreviewPinnedHeight] = useState(PREVIEW_PINNED_GRADIENT_HEIGHT)
  const hillsEnabled = hillsPreset !== 'flat'
  const [previewHelpVisible, setPreviewHelpVisible] = useState(false)

  if (!visible) return null

  return (
    <View style={styles.tuneView}>
      <PageScrollView
        style={styles.formScroll}
        contentContainerStyle={styles.scrollContent}
        stickyHeaderIndices={previewEnabled ? [1] : undefined}
      >
        <View style={styles.header}>{header}</View>
        {!previewEnabled ? (
          <View style={styles.previewToggleWrap}>
            <Card padding="md" style={styles.previewToggleCard}>
              <View style={styles.previewToggleTitleRow}>
                <EyeIcon size={16} color={theme.tune.color} weight="duotone" />
                <View style={styles.previewToggleText}>
                  <View style={styles.previewToggleHeading}>
                    <Text variant="detail" weight="900">
                      Tune Preview
                    </Text>
                    <Touchable
                      hitSlop={8}
                      accessibilityLabel="About Tune Preview"
                      onPress={() => setPreviewHelpVisible(true)}
                    >
                      <QuestionIcon size={14} color={theme.neutral.textMuted} weight="bold" />
                    </Touchable>
                  </View>
                  <Text variant="micro" tone="secondary">
                    {TUNE_PREVIEW_DESCRIPTION}
                  </Text>
                </View>
              </View>
              <Switch
                value={previewEnabled}
                onValueChange={setPreviewEnabled}
                accent={theme.palette.purple.color}
                accessibilityLabel="Enable Tune Preview"
              />
            </Card>
          </View>
        ) : null}
        {previewEnabled ? (
          <View
            pointerEvents="box-none"
            style={{ marginTop: -headerHeight, paddingTop: headerHeight, zIndex: 1 }}
          >
            <View
              style={styles.previewPinned}
              onLayout={(event) => setPreviewPinnedHeight(event.nativeEvent.layout.height)}
            >
              <Canvas style={styles.previewGradient} pointerEvents="none">
                <Rect x={0} y={0} width={width} height={previewPinnedHeight}>
                  <LinearGradient
                    start={vec(0, 0)}
                    end={vec(0, previewPinnedHeight)}
                    colors={previewGradientColors}
                    positions={[0, 0.7, 1]}
                  />
                </Rect>
              </Canvas>
              <TunePreview
                fields={fields}
                pitchInputDegrees={pitchInputDegrees}
                pitchInputActive={pitchInputActive}
                hillsEnabled={hillsEnabled}
                hillHeightMeters={hillHeightMeters}
                hillSpacingMeters={hillSpacingMeters}
                active={active}
                onDisable={() => setPreviewEnabled(false)}
                onHelp={() => setPreviewHelpVisible(true)}
                speedKmh={previewSpeedKmh}
                groundToBoardAngleDegrees={groundToBoardAngleDegrees}
                railId={railId}
                railColorId={railColorId}
              />
            </View>
          </View>
        ) : null}
        <View style={[styles.content, previewEnabled && styles.contentWithPreview]}>
          {previewEnabled ? (
            <TunePreviewScenarioControls
              hillsPreset={hillsPreset}
              onHillsPresetChange={setHillsPreset}
              hillHeightMeters={hillHeightMeters}
              onHillHeightChange={setHillHeightMeters}
              hillSpacingMeters={hillSpacingMeters}
              onHillSpacingChange={setHillSpacingMeters}
              pitchInputDegrees={pitchInputDegrees}
              pitchInputActive={pitchInputActive}
              speedKmh={previewSpeedKmh}
              groundToBoardAngleDegrees={groundToBoardAngleDegrees}
            />
          ) : null}
          {children}
        </View>
      </PageScrollView>

      <InfoModal
        visible={previewHelpVisible}
        variant="warning"
        title="Work in progress"
        message={`Tune Editor is a work in progress and is the only place in this app that can change your board's settings.\n\nTune Preview is not a real-world simulation and will never perfectly represent how your board will behave while riding. It is only a comparison tool to help you understand tune behavior and differences between settings.`}
        onRequestClose={() => setPreviewHelpVisible(false)}
      />
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
  tuneView: { flex: 1, backgroundColor: t.neutral.bg },
  formScroll: { flex: 1, backgroundColor: t.neutral.bg },
  scrollContent: { paddingBottom: FLOATING_ACTION_STATUS_CLEARANCE },
  header: { zIndex: 11 },
  previewToggleWrap: {
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  previewToggleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  previewToggleTitleRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  previewToggleText: { flex: 1, minWidth: 0 },
  previewToggleHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  previewPinned: {
    paddingTop: 0,
    paddingBottom: 0,
    gap: 5,
    overflow: 'hidden',
    zIndex: 1,
  },
  previewGradient: {
    position: 'absolute',
    inset: 0,
  },
  content: {
    backgroundColor: t.neutral.bg,
    padding: 16,
    gap: 16,
  },
  contentWithPreview: {
    marginTop: -18,
    paddingTop: 0,
    zIndex: 2,
  },
}))
