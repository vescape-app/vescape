import * as Haptics from 'expo-haptics'
import { CaretRightIcon, type Icon, type IconWeight } from 'phosphor-react-native'
import type { ReactNode, Ref } from 'react'
import { View, type AccessibilityRole, type StyleProp, type ViewStyle } from 'react-native'

import { IconTile } from '@/components/base/IconTile'
import { Text } from '@/components/base/Text'
import { Touchable, type TouchableProps } from '@/components/base/Touchable'
import { AccentProvider, useAccentColor, useInheritedAccent } from '@/components/controls/accent'
import { RadioIndicator } from '@/components/controls/RadioIndicator'
import { useToneColor } from '@/components/controls/surface'
import { Switch } from '@/components/controls/Switch'
import { interaction, theme, type ThemeColor } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'

type ListRowControl = 'switch' | 'radio'

export interface ListRowProps {
  label: string
  hint?: string
  icon?: Icon
  iconColor?: ThemeColor
  iconWeight?: IconWeight
  leading?: ReactNode
  badge?: ReactNode
  meta?: ReactNode
  right?: ReactNode
  control?: ListRowControl
  children?: ReactNode
  chevron?: boolean
  truncate?: boolean
  selected?: boolean
  destructive?: boolean
  density?: 'regular' | 'compact'
  disabled?: boolean
  busy?: boolean
  checked?: boolean | null
  expanded?: boolean
  onPress?: () => void
  onLongPress?: () => void
  accessibilityRole?: AccessibilityRole
  accessibilityLabel?: string
  testID?: string
  style?: StyleProp<ViewStyle>
  ref?: Ref<View>
}

export function ListRow({
  label,
  hint,
  icon,
  iconColor,
  iconWeight,
  leading,
  badge,
  meta,
  right,
  control,
  children,
  onPress,
  onLongPress,
  chevron = Boolean(onPress && !right && !control),
  truncate = false,
  selected,
  destructive = false,
  density = 'regular',
  disabled,
  busy,
  checked,
  expanded,
  accessibilityRole = control,
  accessibilityLabel,
  testID,
  style,
  ref,
}: ListRowProps) {
  const styles = useStyles()
  const chevronColor = useToneColor('muted')
  const inheritedAccent = useInheritedAccent()
  const accent = destructive ? theme.status.error.color : iconColor
  const selectedColor = useAccentColor(accent)
  const tileColor = accent ?? (inheritedAccent ? theme.palette[inheritedAccent].color : undefined)
  const containerStyle = [
    styles.container,
    density === 'compact' && styles.compactContainer,
    selected && { backgroundColor: theme.alpha(selectedColor, 0.12) },
    disabled && styles.disabled,
    style,
  ]
  const labelText = (
    <Text
      variant="label"
      tone={destructive ? 'error' : 'primary'}
      numberOfLines={truncate ? 1 : undefined}
      style={badge ? styles.badgedLabel : undefined}
    >
      {label}
    </Text>
  )

  const content = (
    <AccentProvider accent={accent}>
      <View style={[styles.row, density === 'compact' && styles.compactRow]}>
        {leading ?? (icon ? <IconTile icon={icon} color={tileColor} weight={iconWeight} /> : null)}
        <View style={styles.body}>
          {badge ? (
            <View style={styles.labelLine}>
              {labelText}
              {badge}
            </View>
          ) : (
            labelText
          )}
          {hint ? (
            <Text
              variant="hint"
              tone={disabled ? 'primary' : 'muted'}
              numberOfLines={truncate ? 1 : undefined}
            >
              {hint}
            </Text>
          ) : null}
          {meta}
        </View>
        {right}
        {control ? (
          <RowControl
            control={control}
            checked={checked}
            busy={busy}
            disabled={disabled}
            onDrag={onPress}
          />
        ) : null}
        {chevron ? (
          <CaretRightIcon size={theme.iconSize.lg} color={chevronColor} weight="bold" />
        ) : null}
      </View>
      {children}
    </AccentProvider>
  )

  return (
    <RowFrame
      ref={ref}
      style={containerStyle}
      onPress={onPress}
      onLongPress={onLongPress}
      haptic={control === 'switch'}
      selected={selected}
      checked={control ? checked === true : (checked ?? undefined)}
      expanded={expanded}
      busy={busy}
      disabled={disabled}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
    >
      {content}
    </RowFrame>
  )
}

interface RowFrameProps extends Omit<TouchableProps, 'feedback' | 'onPress' | 'onLongPress'> {
  onPress?: () => void
  onLongPress?: () => void
  haptic: boolean
}

function RowFrame({ onPress, onLongPress, haptic, ...props }: RowFrameProps) {
  if (!onPress && !onLongPress) {
    const { selected, checked, expanded, busy, disabled, ...view } = props
    return (
      <View
        {...view}
        accessible={props.accessibilityRole ? true : undefined}
        accessibilityState={{ selected, checked, expanded, busy, disabled }}
      />
    )
  }
  const press = () => {
    if (haptic) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    onPress?.()
  }
  return <Touchable {...props} feedback="row" onPress={press} onLongPress={onLongPress} />
}

function RowControl({
  control,
  checked,
  busy,
  disabled,
  onDrag,
}: Pick<ListRowProps, 'checked' | 'busy' | 'disabled'> & {
  control: ListRowControl
  onDrag?: () => void
}) {
  return (
    <View
      pointerEvents={control === 'switch' && onDrag && !disabled ? 'auto' : 'none'}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {control === 'switch' ? (
        <Switch value={checked ?? null} pending={busy} onValueChange={() => onDrag?.()} dragOnly />
      ) : (
        <RadioIndicator selected={checked === true} />
      )}
    </View>
  )
}

const useStyles = createThemedStyles(() => ({
  container: {
    width: '100%',
  },
  disabled: {
    opacity: interaction.disabledOpacity,
  },
  compactContainer: {
    borderRadius: theme.radius.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    gap: theme.space.md,
  },
  compactRow: {
    padding: theme.space.sm,
    gap: theme.space.sm,
  },
  body: {
    flex: 1,
    gap: 2,
  },
  labelLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.sm,
  },
  badgedLabel: {
    flexShrink: 1,
  },
}))
