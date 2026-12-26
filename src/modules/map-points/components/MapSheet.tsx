import { XIcon, type Icon, type IconWeight } from 'phosphor-react-native'
import type { ReactNode } from 'react'
import { TextInput, View, type TextInputProps } from 'react-native'
import { Keyframe } from 'react-native-reanimated'

import { IconButton } from '@/components/base/IconButton'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { GlassSurface } from '@/components/overlays/GlassSurface'
import { theme, type ThemeColor } from '@/constants/theme'
import { textVariants } from '@/constants/typography'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { useResolvedNeutralColors } from '@/hooks/useTheme'

const SHEET_ENTERING = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: 16 }] },
  100: { opacity: 1, transform: [{ translateY: 0 }] },
}).duration(140)

export function MapSheet({
  bottom,
  icon,
  header,
  closeLabel,
  onClose,
  onFocusTarget,
  animateEntrance = false,
  children,
}: {
  bottom: number
  icon: ReactNode
  header: ReactNode
  closeLabel: string
  onClose?: () => void
  onFocusTarget?: () => void
  animateEntrance?: boolean
  children: ReactNode
}) {
  const styles = useStyles()
  const headerContent = (
    <>
      {icon}
      <View style={styles.titleBlock}>{header}</View>
    </>
  )

  return (
    <GlassSurface
      entering={animateEntrance ? SHEET_ENTERING : undefined}
      style={[styles.sheet, { bottom }]}
    >
      <View style={styles.header}>
        {onFocusTarget ? (
          <Touchable
            accessibilityLabel="Center map on target"
            onPress={onFocusTarget}
            style={styles.focusArea}
          >
            {headerContent}
          </Touchable>
        ) : (
          <View style={styles.focusArea}>{headerContent}</View>
        )}
        {onClose ? (
          <IconButton
            icon={XIcon}
            variant="ghost"
            iconColor={theme.neutral.textSecondary}
            accessibilityLabel={closeLabel}
            onPress={onClose}
          />
        ) : null}
      </View>
      {children}
    </GlassSurface>
  )
}

export function MapSheetIcon({
  icon: IconComponent,
  color,
  iconColor = color,
  weight = 'duotone',
}: {
  icon: Icon
  color: ThemeColor
  iconColor?: ThemeColor
  weight?: IconWeight
}) {
  const styles = useStyles()
  return (
    <View style={[styles.icon, { borderColor: color }]}>
      <IconComponent size={theme.iconSize.lg} color={iconColor} weight={weight} />
    </View>
  )
}

export function MapSheetTitle({ children }: { children: string }) {
  return (
    <Text variant="label" weight="900" numberOfLines={1}>
      {children}
    </Text>
  )
}

export function MapSheetInput({ style, ...props }: TextInputProps) {
  const styles = useStyles()
  const { textMuted } = useResolvedNeutralColors()
  return (
    <TextInput
      allowFontScaling={false}
      placeholderTextColor={textMuted}
      style={[styles.input, style]}
      {...props}
    />
  )
}

const useStyles = createThemedStyles((t) => ({
  sheet: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 45,
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  header: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  focusArea: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  titleBlock: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  icon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.neutral.surfaceDeep,
  },
  input: {
    ...textVariants.detail,
    fontWeight: '700',
    minHeight: 42,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    paddingHorizontal: 12,
    backgroundColor: t.alpha(t.neutral.bg, 0.75),
    borderColor: t.alpha(t.neutral.textSecondary, 0.3),
    color: t.neutral.textPrimary,
  },
}))
