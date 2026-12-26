import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import {
  CheckIcon,
  BatteryChargingIcon,
  CompassIcon,
  FadersIcon,
  FireIcon,
  FlagCheckeredIcon,
  GaugeIcon,
  GearSixIcon,
  HeartbeatIcon,
  LeafIcon,
  LightningIcon,
  MountainsIcon,
  RoadHorizonIcon,
  RocketLaunchIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  SnowflakeIcon,
  SparkleIcon,
  SunHorizonIcon,
  TargetIcon,
  TireIcon,
  WaveSineIcon,
  WindIcon,
  WrenchIcon,
  type Icon,
} from 'phosphor-react-native'

import { InlineError } from '@/components/base/InlineError'
import { Text } from '@/components/base/Text'
import { Input } from '@/components/forms/Input'
import { DialogActions } from '@/components/modals/DialogActions'
import { FadeCardModal } from '@/components/modals/FadeCardModal'
import {
  DEFAULT_TUNE_PROFILE_COLOR,
  DEFAULT_TUNE_PROFILE_ICON,
  TUNE_PROFILE_COLOR_IDS,
  TUNE_PROFILE_ICON_IDS,
  tuneProfileColorId,
  tuneProfileIconId,
  type TuneProfileColorId,
  type TuneProfileIconId,
} from '@/modules/tune/lib/profileMetadata'
import { theme, type ThemeColor } from '@/constants/theme'

export interface TuneProfileMetadataValue {
  name: string
  icon: TuneProfileIconId
  color: TuneProfileColorId
}

interface TuneProfileMetadataModalProps {
  visible: boolean
  title: string
  confirmLabel: string
  initialValue?: Partial<TuneProfileMetadataValue>
  onConfirm: (value: TuneProfileMetadataValue) => void
  onRequestClose: () => void
  onClosed?: () => void
  loading?: boolean
  error?: string | null
}

interface PaletteTheme {
  bg: ThemeColor
  border: ThemeColor
  color: ThemeColor
  text: ThemeColor
}

const BODY_MAX_HEIGHT = 420

const ICONS: Record<TuneProfileIconId, Icon> = {
  'sliders-horizontal': SlidersHorizontalIcon,
  faders: FadersIcon,
  lightning: LightningIcon,
  mountains: MountainsIcon,
  'road-horizon': RoadHorizonIcon,
  'rocket-launch': RocketLaunchIcon,
  gauge: GaugeIcon,
  'wave-sine': WaveSineIcon,
  snowflake: SnowflakeIcon,
  'sun-horizon': SunHorizonIcon,
  'battery-charging': BatteryChargingIcon,
  compass: CompassIcon,
  fire: FireIcon,
  'flag-checkered': FlagCheckeredIcon,
  'gear-six': GearSixIcon,
  heartbeat: HeartbeatIcon,
  leaf: LeafIcon,
  'shield-check': ShieldCheckIcon,
  sparkle: SparkleIcon,
  target: TargetIcon,
  tire: TireIcon,
  wind: WindIcon,
  wrench: WrenchIcon,
}

const ICON_LABELS: Record<TuneProfileIconId, string> = {
  'sliders-horizontal': 'Tune',
  faders: 'Control',
  lightning: 'Power',
  mountains: 'Trail',
  'road-horizon': 'Street',
  'rocket-launch': 'Fast',
  gauge: 'Stable',
  'wave-sine': 'Smooth',
  snowflake: 'Chill',
  'sun-horizon': 'Cruise',
  'battery-charging': 'Battery',
  compass: 'Explore',
  fire: 'Hot',
  'flag-checkered': 'Race',
  'gear-six': 'Technical',
  heartbeat: 'Responsive',
  leaf: 'Eco',
  'shield-check': 'Safe',
  sparkle: 'Clean',
  target: 'Precise',
  tire: 'Grip',
  wind: 'Flow',
  wrench: 'Setup',
}

const COLORS: Record<TuneProfileColorId, PaletteTheme> = {
  purple: theme.palette.purple,
  cyan: theme.palette.cyan,
  sky: theme.palette.sky,
  green: theme.palette.green,
  amber: theme.palette.amber,
  orange: theme.palette.orange,
  red: theme.palette.red,
  yellow: theme.palette.yellow,
  blue: theme.palette.blue,
  fuchsia: theme.palette.fuchsia,
  pink: theme.palette.pink,
  violet: theme.palette.violet,
}

export function tuneProfileIconComponent(icon: string | null | undefined): Icon {
  return ICONS[tuneProfileIconId(icon)]
}

export function TuneProfileIcon({
  icon,
  size,
  color,
  weight = 'duotone',
}: {
  icon: string | null | undefined
  size: number
  color: ThemeColor
  weight?: 'thin' | 'light' | 'regular' | 'bold' | 'fill' | 'duotone'
}) {
  const IconComponent = ICONS[tuneProfileIconId(icon)]
  return <IconComponent size={size} color={color} weight={weight} />
}

export function tuneProfileColorTheme(color: string | null | undefined): PaletteTheme {
  return COLORS[tuneProfileColorId(color)]
}

function initialDraft(value: Partial<TuneProfileMetadataValue> | undefined) {
  return {
    name: value?.name ?? '',
    icon: tuneProfileIconId(value?.icon ?? DEFAULT_TUNE_PROFILE_ICON),
    color: tuneProfileColorId(value?.color ?? DEFAULT_TUNE_PROFILE_COLOR),
  }
}

export function TuneProfileMetadataModal({
  visible,
  title,
  confirmLabel,
  initialValue,
  onConfirm,
  onRequestClose,
  onClosed,
  loading = false,
  error,
}: TuneProfileMetadataModalProps) {
  const [draft, setDraft] = useState(() => initialDraft(initialValue))
  const [prevVisible, setPrevVisible] = useState(visible)
  if (visible !== prevVisible) {
    setPrevVisible(visible)
    if (visible) setDraft(initialDraft(initialValue))
  }
  const accent = COLORS[draft.color]

  const confirm = () => {
    const name = draft.name.trim()
    if (name) onConfirm({ ...draft, name })
  }

  return (
    <FadeCardModal
      visible={visible}
      onRequestClose={onRequestClose}
      onClosed={onClosed}
      dismissDisabled={loading}
      title={title}
      showClose={false}
      bodyMaxHeight={BODY_MAX_HEIGHT}
      cardStyle={styles.card}
      footer={
        <DialogActions
          confirmLabel={confirmLabel}
          confirmIcon={CheckIcon}
          confirmAccent={accent.color}
          loading={loading}
          onConfirm={confirm}
          onCancel={onRequestClose}
        />
      }
    >
      <View style={styles.body}>
        <Input
          style={styles.nameInput}
          value={draft.name}
          onChangeText={(name) => setDraft((current) => ({ ...current, name }))}
          placeholder="Tune name"
          placeholderTextColor={theme.neutral.textDim}
          autoFocus
          selectTextOnFocus
          editable={!loading}
        />
        <InlineError message={error} />

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Icon</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.iconRow}
          >
            {TUNE_PROFILE_ICON_IDS.map((iconId) => {
              const selected = iconId === draft.icon
              return (
                <Pressable
                  key={iconId}
                  style={[
                    styles.iconChoice,
                    selected && { borderColor: accent.border, backgroundColor: accent.bg },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={ICON_LABELS[iconId]}
                  accessibilityState={{ selected }}
                  disabled={loading}
                  onPress={() => setDraft((current) => ({ ...current, icon: iconId }))}
                >
                  <TuneProfileIcon
                    icon={iconId}
                    size={22}
                    color={selected ? accent.color : theme.neutral.textSecondary}
                  />
                </Pressable>
              )
            })}
          </ScrollView>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Color</Text>
          <View style={styles.colorGrid}>
            {TUNE_PROFILE_COLOR_IDS.map((colorId) => {
              const swatch = COLORS[colorId]
              const selected = colorId === draft.color
              return (
                <Pressable
                  key={colorId}
                  style={[
                    styles.colorChoice,
                    { borderColor: selected ? swatch.color : theme.neutral.border },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`${colorId} color`}
                  accessibilityState={{ selected }}
                  disabled={loading}
                  onPress={() => setDraft((current) => ({ ...current, color: colorId }))}
                >
                  <View style={[styles.swatch, { backgroundColor: swatch.bg }]}>
                    <View style={[styles.swatchLine, { backgroundColor: swatch.color }]} />
                    {selected ? <CheckIcon size={14} color={swatch.color} weight="bold" /> : null}
                  </View>
                </Pressable>
              )
            })}
          </View>
        </View>
      </View>
    </FadeCardModal>
  )
}

const styles = StyleSheet.create({
  card: {
    maxWidth: 420,
  },
  body: {
    gap: 16,
  },
  nameInput: {
    fontSize: 16,
    fontWeight: '700',
  },
  section: {
    gap: 10,
  },
  sectionTitle: {
    color: theme.neutral.textMuted,
    fontSize: 12,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  iconRow: {
    gap: 8,
    paddingRight: 8,
  },
  iconChoice: {
    width: 42,
    height: 42,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.neutral.border,
    backgroundColor: theme.neutral.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colorGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  colorChoice: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatch: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  swatchLine: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 4,
    left: 0,
  },
})
