import { InlineError } from '@/components/base/InlineError'
import { PageScrollView } from '@/components/base/PageScrollView'
import { StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useEffect, useState } from 'react'
import {
  cancelAnimation,
  Easing,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated'
import {
  ArrowRightIcon,
  BellRingingIcon,
  BookmarkSimpleIcon,
  BriefcaseIcon,
  GhostIcon,
  HouseIcon,
  ScalesIcon,
} from 'phosphor-react-native'

import { EmptyState } from '@/components/base/EmptyState'
import { Banner } from '@/components/base/Banner'
import { TickText } from '@/components/base/TickText'
import type { MonoValueAlign } from '@/components/base/MonoValue'
import { IconHero } from '@/components/settings/IconHero'
import { Button } from '@/components/base/Button'
import { SectionHeader } from '@/components/base/SectionHeader'
import { Placeholder } from '@/components/base/Placeholder'
import { SkeletonLine, SkeletonPulse } from '@/components/base/Skeleton'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow, ToggleRow } from '@/components/dev/ShowcaseControls'
import { CountdownRing, ProgressRing } from '@/components/base/ProgressRing'
import { WizardProgress } from '@/components/base/WizardProgress'
import {
  ActionCardShowcase,
  TransferRouteShowcase,
} from '@/screens/showcase/base/TransferShowcases'
import { theme, type MonoWeight } from '@/constants/theme'
import { SHOWCASE_ICONS } from '@/screens/showcase/showcaseIcons'

function PlaceholderShowcase() {
  const [showTitle, setShowTitle] = useState(true)
  const [showAction, setShowAction] = useState(true)
  const [compact, setCompact] = useState(false)
  const [colorKey, setColorKey] = useState<'muted' | 'sky' | 'error'>('muted')
  const color = {
    muted: theme.neutral.textMuted,
    sky: theme.palette.sky.color,
    error: theme.status.error.color,
  }[colorKey]

  return (
    <ShowcaseCard
      name="Placeholder"
      controls={
        <>
          <ToggleRow label="showTitle" value={showTitle} onToggle={setShowTitle} />
          <ToggleRow label="showAction" value={showAction} onToggle={setShowAction} />
          <ToggleRow label="compact" value={compact} onToggle={setCompact} />
          <ChipRow
            label="iconColor"
            options={['muted', 'sky', 'error']}
            selected={colorKey}
            onSelect={(value) => setColorKey(value as typeof colorKey)}
          />
        </>
      }
    >
      <View style={{ height: 220 }}>
        <Placeholder
          iconColor={color}
          icon={GhostIcon}
          compact={compact}
          title={showTitle ? 'No data yet' : undefined}
          description="Connect board to start streaming telemetry"
          action={
            showAction ? (
              <Button label="Get started" size="lg" icon={ArrowRightIcon} onPress={() => {}} />
            ) : null
          }
        />
      </View>
    </ShowcaseCard>
  )
}

function EmptyStateShowcase() {
  const [showAction, setShowAction] = useState(true)

  return (
    <ShowcaseCard
      name="EmptyState"
      controls={<ToggleRow label="action" value={showAction} onToggle={setShowAction} />}
    >
      <EmptyState
        icons={[
          { icon: HouseIcon, accent: 'purple' },
          { icon: BookmarkSimpleIcon, accent: 'green' },
          { icon: BriefcaseIcon, accent: 'sky' },
        ]}
        title="Save the spots you ride to"
        description="Say what the rider gets, in one or two short sentences."
        action={showAction ? { label: 'Add place', onPress: () => {} } : undefined}
      />
    </ShowcaseCard>
  )
}

function BannerShowcase() {
  const [variant, setVariant] = useState<'info' | 'warning' | 'error'>('warning')
  const [showTitle, setShowTitle] = useState(true)

  return (
    <ShowcaseCard
      name="Banner"
      controls={
        <>
          <ChipRow
            label="variant"
            options={['info', 'warning', 'error']}
            selected={variant}
            onSelect={(v) => setVariant(v as typeof variant)}
          />
          <ToggleRow label="title" value={showTitle} onToggle={setShowTitle} />
        </>
      }
    >
      <Banner
        variant={variant}
        title={showTitle ? 'Work in progress' : undefined}
        message="Tune editing is experimental. Do not sync changes to the board until this feature is stable."
      />
    </ShowcaseCard>
  )
}

function InlineErrorShowcase() {
  const [centered, setCentered] = useState(false)
  const [visible, setVisible] = useState(true)

  return (
    <ShowcaseCard
      name="InlineError"
      controls={
        <>
          <ToggleRow label="centered" value={centered} onToggle={setCentered} />
          <ToggleRow label="message" value={visible} onToggle={setVisible} />
        </>
      }
    >
      <InlineError
        message={visible ? 'Could not remove the board. Try again.' : null}
        align={centered ? 'center' : 'left'}
      />
    </ShowcaseCard>
  )
}

function TickTextShowcase() {
  const [weight, setWeight] = useState<MonoWeight>('700')
  const [align, setAlign] = useState<MonoValueAlign>('right')
  const [empty, setEmpty] = useState(false)
  const value = useSharedValue<number | null>(0)

  useEffect(() => {
    if (empty) {
      cancelAnimation(value)
      value.value = null
      return
    }
    value.value = withRepeat(withTiming(42.7, { duration: 3000, easing: Easing.linear }), -1, true)
    return () => cancelAnimation(value)
  }, [empty, value])

  return (
    <ShowcaseCard
      name="TickText / MonoValue"
      controls={
        <>
          <ChipRow
            label="weight"
            options={['500', '600', '700', '800']}
            selected={weight}
            onSelect={(v) => setWeight(v as MonoWeight)}
          />
          <ChipRow
            label="align"
            options={['left', 'center', 'right']}
            selected={align}
            onSelect={(v) => setAlign(v as MonoValueAlign)}
          />
          <ToggleRow label="no value (unit placeholder)" value={empty} onToggle={setEmpty} />
        </>
      }
    >
      <View style={styles.tickBox}>
        <TickText
          value={value}
          decimals={1}
          unit=" km/h"
          size={28}
          weight={weight}
          align={align}
          color={theme.telemetry.speed}
          style={styles.tickValue}
        />
        <TickText
          value={value}
          decimals={0}
          unit="%"
          size={12}
          weight={weight}
          align={align}
          color={theme.neutral.textMuted}
          style={styles.tickValue}
        />
      </View>
    </ShowcaseCard>
  )
}

function SectionHeaderShowcase() {
  return (
    <ShowcaseCard name="SectionHeader">
      <SectionHeader icon={BellRingingIcon} color={theme.palette.yellow.color} title="Alerts" />
      <SectionHeader
        icon={ScalesIcon}
        title="Cell balance"
        description="20S pack"
        right={<Button label="Preview" variant="caution" size="sm" onPress={() => {}} />}
      />
      <SectionHeader
        icon={BellRingingIcon}
        title="Centred"
        description="Centred variant"
        align="center"
      />
    </ShowcaseCard>
  )
}

function SkeletonShowcase() {
  const [staggered, setStaggered] = useState(true)
  return (
    <ShowcaseCard
      name="Skeleton"
      controls={<ToggleRow label="staggered" value={staggered} onToggle={setStaggered} />}
    >
      <View style={styles.skeletonRow}>
        {[0, 1, 2].map((index) => (
          <SkeletonPulse key={index} index={staggered ? index : 0} style={styles.skeletonTile}>
            <SkeletonLine lineHeight={18} width="80%" />
            <SkeletonLine lineHeight={15} width="60%" />
            <SkeletonLine lineHeight={15} width="45%" />
          </SkeletonPulse>
        ))}
      </View>
    </ShowcaseCard>
  )
}

function ProgressRingShowcase() {
  const [progress, setProgress] = useState('0.6')
  const [countdown, setCountdown] = useState(false)
  const ring = { size: 40, color: theme.palette.amber.color }

  return (
    <ShowcaseCard
      name="ProgressRing"
      controls={
        <>
          <ChipRow
            label="progress"
            options={['0', '0.3', '0.6', '1']}
            selected={progress}
            onSelect={setProgress}
          />
          <ToggleRow label="countdown" value={countdown} onToggle={setCountdown} />
        </>
      }
    >
      {countdown ? (
        <CountdownRing {...ring} durationMs={2_000} />
      ) : (
        <ProgressRing {...ring} progress={Number(progress)} />
      )}
    </ShowcaseCard>
  )
}

const WIZARD_COLORS = [
  theme.palette.sky.color,
  theme.palette.teal.color,
  theme.palette.green.color,
  theme.palette.amber.color,
  theme.palette.purple.color,
]

function WizardProgressShowcase() {
  const [step, setStep] = useState('1')
  const [substeps, setSubsteps] = useState(false)

  return (
    <ShowcaseCard
      name="WizardProgress"
      controls={
        <>
          <ChipRow
            label="step"
            options={['0', '1', '2', '3', '4']}
            selected={step}
            onSelect={setStep}
          />
          <ToggleRow label="substeps" value={substeps} onToggle={setSubsteps} />
        </>
      }
    >
      <WizardProgress
        step={Number(step)}
        colors={WIZARD_COLORS}
        substep={substeps ? { index: 1, total: 3 } : undefined}
      />
    </ShowcaseCard>
  )
}

export default function BaseComponentsPage() {
  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icons={SHOWCASE_ICONS.base}
          description="SectionHeader, Banner, ActionCard, TransferRoute, EmptyState, Placeholder, Skeleton, TickText."
        />
        <SectionHeaderShowcase />
        <WizardProgressShowcase />
        <ProgressRingShowcase />
        <EmptyStateShowcase />
        <PlaceholderShowcase />
        <SkeletonShowcase />
        <BannerShowcase />
        <InlineErrorShowcase />
        <ActionCardShowcase />
        <TransferRouteShowcase />
        <TickTextShowcase />
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.neutral.bg },
  content: { padding: 12, gap: 12, paddingBottom: 40 },
  skeletonRow: { flexDirection: 'row', gap: 10 },
  skeletonTile: { flex: 1, gap: 4 },
  tickBox: {
    gap: 6,
    borderWidth: 1,
    borderColor: theme.neutral.border,
    borderRadius: 6,
    padding: 8,
  },
  tickValue: { alignSelf: 'stretch' },
})
