import { StyleSheet, View } from 'react-native'
import { useState } from 'react'
import {
  ArrowFatLinesUpIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowsClockwiseIcon,
  CameraIcon,
  CheckIcon,
  ClockCounterClockwiseIcon,
  DatabaseIcon,
  FadersIcon,
  GearSixIcon,
  HeartIcon,
  RecordIcon,
  SpeakerHighIcon,
  StopIcon,
  TrashIcon,
  UsersThreeIcon,
} from 'phosphor-react-native'

import { Button } from '@/components/base/Button'
import { IconButton, type IconButtonVariant } from '@/components/base/IconButton'
import {
  IconButtonExtension,
  IconButtonExtensionStat,
} from '@/components/controls/IconButtonExtension'
import { SurfaceProvider } from '@/components/controls/surface'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow, ToggleRow } from '@/components/dev/ShowcaseControls'
import type { Surface } from '@/constants/surfaceColors'
import { theme } from '@/constants/theme'

const ICON_BUTTON_VARIANTS: IconButtonVariant[] = ['soft', 'ghost']
const SURFACES: Surface[] = ['neutral', 'control']

const noop = () => undefined

export function IconButtonShowcase() {
  const [loading, setLoading] = useState(false)
  const [disabled, setDisabled] = useState(false)
  const [dot, setDot] = useState(true)
  const [takeover, setTakeover] = useState('backup')
  const [progress, setProgress] = useState('40%')
  const [variant, setVariant] = useState<IconButtonVariant>('soft')
  const [surface, setSurface] = useState<Surface>('neutral')

  const activeTakeover =
    takeover === 'none'
      ? null
      : takeover === 'update'
        ? { icon: ArrowFatLinesUpIcon, accent: theme.settingsIcon.update }
        : takeover === 'readout' || takeover === 'timed readout'
          ? {
              accent: theme.palette.sky.color,
              readout: {
                value: '+12.5°',
                caption: takeover === 'timed readout' ? '18s' : undefined,
              },
            }
          : {
              icon: takeover === 'maintenance' ? DatabaseIcon : ArrowsClockwiseIcon,
              accent:
                takeover === 'maintenance' ? theme.settingsIcon.database : theme.settingsIcon.sync,
              progress: progress === 'none' ? undefined : Number.parseInt(progress, 10) / 100,
            }

  return (
    <ShowcaseCard
      name="IconButton"
      controls={
        <>
          <ChipRow
            label="variant"
            options={ICON_BUTTON_VARIANTS}
            selected={variant}
            onSelect={(v) => setVariant(v as IconButtonVariant)}
          />
          <ChipRow
            label="surface"
            options={SURFACES}
            selected={surface}
            onSelect={(v) => setSurface(v as Surface)}
          />
          <ToggleRow label="loading" value={loading} onToggle={setLoading} />
          <ToggleRow label="disabled" value={disabled} onToggle={setDisabled} />
          <ToggleRow label="dot" value={dot} onToggle={setDot} />
          <ChipRow
            label="takeover"
            options={['none', 'update', 'backup', 'maintenance', 'readout', 'timed readout']}
            selected={takeover}
            onSelect={setTakeover}
          />
          <ChipRow
            label="progress"
            options={['none', '10%', '40%', '85%']}
            selected={progress}
            onSelect={setProgress}
          />
        </>
      }
    >
      <SurfaceProvider surface={surface}>
        <View style={surface === 'control' ? styles.controlStage : undefined}>
          <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
            <View style={{ gap: 8, alignItems: 'center' }}>
              <IconButton
                icon={ArrowLeftIcon}
                variant={variant}
                onPress={() => {}}
                loading={loading}
                disabled={disabled}
              />
              <IconButton
                icon={GearSixIcon}
                size="lg"
                variant={variant}
                onPress={() => {}}
                loading={loading}
                disabled={disabled}
              />
            </View>
            <View style={{ gap: 8, alignItems: 'center' }}>
              <IconButton
                icon={TrashIcon}
                destructive
                variant={variant}
                onPress={() => {}}
                loading={loading}
                disabled={disabled}
              />
              <IconButton
                icon={TrashIcon}
                size="lg"
                destructive
                variant={variant}
                onPress={() => {}}
                loading={loading}
                disabled={disabled}
              />
            </View>
            <View style={{ gap: 8, alignItems: 'center' }}>
              <IconButton
                icon={GearSixIcon}
                takeover={activeTakeover}
                dot={dot ? theme.status.upgrade.color : undefined}
                accessibilityLabel="Settings"
                variant={variant}
                onPress={() => {}}
                loading={loading}
                disabled={disabled}
              />
              <IconButton
                icon={GearSixIcon}
                size="lg"
                takeover={activeTakeover}
                dot={dot ? theme.status.upgrade.color : undefined}
                accessibilityLabel="Settings"
                variant={variant}
                onPress={() => {}}
                loading={loading}
                disabled={disabled}
              />
            </View>
            <View style={{ gap: 8, alignItems: 'center' }}>
              <IconButton
                icon={UsersThreeIcon}
                dot={dot ? theme.palette.rideTogether.color : undefined}
                accessibilityLabel="Nearby ride"
                variant={variant}
                onPress={() => {}}
                loading={loading}
                disabled={disabled}
              />
              <IconButton
                icon={UsersThreeIcon}
                size="lg"
                dot={dot ? theme.palette.rideTogether.color : undefined}
                accessibilityLabel="Nearby ride"
                variant={variant}
                onPress={() => {}}
                loading={loading}
                disabled={disabled}
              />
            </View>
          </View>
          <View style={styles.accentRow}>
            <IconButton
              icon={CameraIcon}
              accessibilityLabel="Add photo"
              accent={theme.palette.purple.color}
              variant={variant}
              onPress={() => {}}
              loading={loading}
              disabled={disabled}
            />
            <IconButton
              icon={HeartIcon}
              accessibilityLabel="Favorite"
              accent={theme.palette.amber.color}
              variant={variant}
              onPress={() => {}}
              loading={loading}
              disabled={disabled}
            />
            <IconButton
              icon={RecordIcon}
              accessibilityLabel="Record"
              accent={theme.palette.red.color}
              size="md"
              variant={variant}
              onPress={() => {}}
              loading={loading}
              disabled={disabled}
            />
            <IconButton
              icon={StopIcon}
              accessibilityLabel="Stop recording"
              accent={theme.palette.red.color}
              size="lg"
              variant={variant}
              onPress={() => {}}
              loading={loading}
              disabled={disabled}
            />
          </View>
        </View>
      </SurfaceProvider>
    </ShowcaseCard>
  )
}

export function ButtonShowcase() {
  const [loading, setLoading] = useState(false)
  const [disabled, setDisabled] = useState(false)

  return (
    <ShowcaseCard
      name="Button"
      controls={
        <>
          <ToggleRow label="loading" value={loading} onToggle={setLoading} />
          <ToggleRow label="disabled" value={disabled} onToggle={setDisabled} />
        </>
      }
    >
      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Button
            label="Primary"
            variant="primary"
            onPress={() => {}}
            loading={loading}
            disabled={disabled}
          />
          <Button
            label="Secondary"
            variant="secondary"
            onPress={() => {}}
            loading={loading}
            disabled={disabled}
          />
          <Button
            label="Tune"
            variant="tune"
            icon={FadersIcon}
            onPress={() => {}}
            loading={loading}
            disabled={disabled}
          />
          <Button
            label="Icon color"
            icon={FadersIcon}
            iconColor={theme.palette.orange.color}
            iconWeight="duotone"
            onPress={() => {}}
            loading={loading}
            disabled={disabled}
          />
          <Button
            label="Dynamic accent"
            icon={FadersIcon}
            accent={theme.palette.pink.color}
            onPress={() => {}}
            loading={loading}
            disabled={disabled}
          />
          <Button
            label="Enabled"
            variant="success"
            icon={CheckIcon}
            onPress={() => {}}
            loading={loading}
            disabled={disabled}
          />
          <Button
            label="Preview"
            variant="caution"
            icon={SpeakerHighIcon}
            onPress={() => {}}
            loading={loading}
            disabled={disabled}
          />
          <Button
            label="Delete"
            variant="destructive"
            onPress={() => {}}
            loading={loading}
            disabled={disabled}
          />
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button
            style={{ flex: 1 }}
            label="With icon"
            variant="primary"
            icon={TrashIcon}
            size="sm"
            onPress={() => {}}
            loading={loading}
            disabled={disabled}
          />
          <Button
            style={{ flex: 1 }}
            label="Skip"
            variant="accent"
            icon={ArrowRightIcon}
            iconPosition="right"
            size="sm"
            onPress={() => {}}
            loading={loading}
            disabled={disabled}
          />
          <Button
            style={{ flex: 1 }}
            label="Ride"
            variant="rideTogether"
            size="sm"
            onPress={() => {}}
            loading={loading}
            disabled={disabled}
          />
        </View>
      </View>
    </ShowcaseCard>
  )
}

const EXTENSION_SIZES = ['sm', 'md', 'lg'] as const

export function IconButtonExtensionShowcase() {
  const [content, setContent] = useState<
    'none' | 'count' | 'one stat' | 'two stats' | 'custom' | 'interactive'
  >('two stats')
  const [size, setSize] = useState<(typeof EXTENSION_SIZES)[number]>('lg')
  const [direction, setDirection] = useState<'up' | 'down'>('up')
  const [dot, setDot] = useState(false)
  const [disabled, setDisabled] = useState(false)
  const [blink, setBlink] = useState(false)
  const [liked, setLiked] = useState(false)
  const [fullWidth, setFullWidth] = useState(false)

  const extension = {
    none: null,
    count: <IconButtonExtensionStat value="3" color={theme.palette.blue.color} />,
    'one stat': <IconButtonExtensionStat value="9.9" unit="km" />,
    'two stats': (
      <>
        <IconButtonExtensionStat value="9.9" unit="km" />
        <IconButtonExtensionStat value="40" unit="min" />
      </>
    ),
    custom: <HeartIcon size={18} color={theme.palette.pink.color} weight="fill" />,
    interactive: (
      <IconButton
        icon={HeartIcon}
        size="sm"
        accent={liked ? theme.palette.pink.color : undefined}
        onPress={() => setLiked((v) => !v)}
      />
    ),
  }[content]

  return (
    <ShowcaseCard
      name="IconButtonExtension"
      controls={
        <>
          <ChipRow
            label="extension"
            options={['none', 'count', 'one stat', 'two stats', 'custom', 'interactive']}
            selected={content}
            onSelect={(v) => setContent(v as typeof content)}
          />
          <ChipRow
            label="button size"
            options={[...EXTENSION_SIZES]}
            selected={size}
            onSelect={(v) => setSize(v as typeof size)}
          />
          <ChipRow
            label="direction"
            options={['up', 'down']}
            selected={direction}
            onSelect={(v) => setDirection(v as typeof direction)}
          />
          <ToggleRow label="button dot" value={dot} onToggle={setDot} />
          <ToggleRow label="blink" value={blink} onToggle={setBlink} />
          <ToggleRow label="full width" value={fullWidth} onToggle={setFullWidth} />
          <ToggleRow label="disabled" value={disabled} onToggle={setDisabled} />
        </>
      }
    >
      <View style={styles.centeredPreview}>
        <IconButtonExtension
          extension={extension}
          direction={direction}
          blink={blink}
          horizontalPadding={fullWidth ? 0 : undefined}
          edgePadding={fullWidth ? 0 : undefined}
          onPress={content === 'interactive' ? undefined : noop}
          disabled={disabled}
        >
          <IconButton
            icon={ClockCounterClockwiseIcon}
            size={size}
            dot={dot ? theme.status.upgrade.color : undefined}
            disabled={disabled}
            onPress={noop}
          />
        </IconButtonExtension>
      </View>
    </ShowcaseCard>
  )
}

const styles = StyleSheet.create({
  accentRow: { flexDirection: 'row', gap: 12, alignItems: 'center', marginTop: 12 },
  centeredPreview: { alignItems: 'center', paddingVertical: 12 },
  controlStage: {
    backgroundColor: theme.control.background,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.control.border,
    padding: 12,
  },
})
