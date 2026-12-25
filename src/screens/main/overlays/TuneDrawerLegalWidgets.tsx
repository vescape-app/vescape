import { Pressable, StyleSheet, View } from 'react-native'
import { SirenIcon, SpeedometerIcon, WarningCircleIcon } from 'phosphor-react-native'

import { Switch } from '@/components/controls/Switch'
import { Text } from '@/components/base/Text'
import { useResolvedSecondaryWidgetSurface } from '@/components/widgets/widgetSurface'
import { theme } from '@/constants/theme'

interface LegalModeWidgetProps {
  value: boolean
  description: string
  warning: boolean
  onValueChange: (value: boolean) => void
  onWarningPress: () => void
}

export function LegalModeWidget({
  value,
  description,
  warning,
  onValueChange,
  onWarningPress,
}: LegalModeWidgetProps) {
  const surface = useResolvedSecondaryWidgetSurface()

  return (
    <Pressable
      style={({ pressed }) => [
        surface,
        styles.legalModeWidget,
        value && styles.legalModeWidgetActive,
        pressed && styles.legalModeWidgetPressed,
      ]}
      accessibilityRole="switch"
      accessibilityLabel="Legal Mode"
      accessibilityState={{ checked: value }}
      onPress={() => onValueChange(!value)}
    >
      <SirenIcon size={22} color={theme.status.error.color} weight="duotone" />
      <View style={styles.legalModeText}>
        <View style={styles.legalModeTitleRow}>
          <Text style={styles.legalModeLabel} numberOfLines={1}>
            Legal mode
          </Text>
          {warning ? (
            <Pressable
              style={styles.legalWarningButton}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Legal road status warning"
              onPress={(event) => {
                event.stopPropagation()
                onWarningPress()
              }}
            >
              <WarningCircleIcon size={15} color={theme.status.error.color} weight="fill" />
            </Pressable>
          ) : null}
        </View>
        <Text style={styles.legalModeDescription} numberOfLines={1}>
          {description}
        </Text>
      </View>
      <View pointerEvents="none">
        <Switch value={value} onValueChange={onValueChange} accent={theme.status.error.color} />
      </View>
    </Pressable>
  )
}

export function LegalMapWidget({ disabled, onPress }: { disabled: boolean; onPress: () => void }) {
  const surface = useResolvedSecondaryWidgetSurface()

  return (
    <Pressable
      style={({ pressed }) => [
        surface,
        styles.legalMapWidget,
        disabled && styles.legalMapWidgetDisabled,
        pressed && styles.legalMapWidgetPressed,
      ]}
      accessibilityRole="button"
      accessibilityLabel="Legal limits map"
      accessibilityElementsHidden={disabled}
      importantForAccessibility={disabled ? 'no-hide-descendants' : 'auto'}
      disabled={disabled}
      onPress={onPress}
    >
      <SpeedometerIcon size={24} color={theme.palette.green.color} weight="duotone" />
      <View style={styles.legalMapText}>
        <Text style={styles.legalMapLabel} numberOfLines={1}>
          Map
        </Text>
        <Text style={styles.legalMapDescription} numberOfLines={1}>
          limits
        </Text>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  legalModeWidget: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 14,
    paddingHorizontal: 14,
  },
  legalModeWidgetActive: {
    borderColor: theme.status.error.border,
  },
  legalModeWidgetPressed: {
    backgroundColor: theme.neutral.surface,
  },
  legalModeTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legalModeLabel: {
    color: theme.neutral.textPrimary,
    fontSize: 15,
    fontWeight: '700',
  },
  legalModeText: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  legalModeDescription: {
    color: theme.neutral.textMuted,
    fontSize: 11,
    fontWeight: '700',
  },
  legalWarningButton: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.neutral.surfaceDeep,
    borderWidth: 1,
    borderColor: theme.status.error.border,
  },
  legalMapWidget: {
    width: 82,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 6,
    paddingVertical: 14,
    paddingHorizontal: 10,
  },
  legalMapWidgetPressed: {
    backgroundColor: theme.neutral.surface,
  },
  legalMapWidgetDisabled: {
    opacity: 0.4,
  },
  legalMapLabel: {
    color: theme.neutral.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  legalMapText: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  legalMapDescription: {
    color: theme.neutral.textMuted,
    fontSize: 10,
    fontWeight: '700',
  },
})
