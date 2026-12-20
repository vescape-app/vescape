import { Fragment } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import type { Href } from 'expo-router'
import {
  BluetoothConnectedIcon,
  BookmarkSimpleIcon,
  CaretRightIcon,
  ClockCounterClockwiseIcon,
  EngineIcon,
  MapTrifoldIcon,
  SpeakerHighIcon,
  SquaresFourIcon,
  WatchIcon,
  type Icon,
} from 'phosphor-react-native'

import { Text } from '@/components/base/Text'
import {
  useResolvedSecondaryWidgetPressed,
  useResolvedSecondaryWidgetSurface,
} from '@/components/widgets/widgetSurface'
import { theme, type ThemeColor } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { AccessoryIcon } from '@/modules/accessories/constants/accessoryIcon'
import { routes } from '@/navigation/routes'

interface Shortcut {
  icon: Icon
  accent: ThemeColor
  label: string
  route: Href
}

const SHORTCUT_ROWS: readonly (readonly Shortcut[])[] = [
  [
    {
      icon: BookmarkSimpleIcon,
      accent: theme.settingsIcon.privacyZones,
      label: 'Places',
      route: routes.settingsPlaces,
    },
    {
      icon: SpeakerHighIcon,
      accent: theme.settingsIcon.sounds,
      label: 'Sounds',
      route: routes.settingsSounds,
    },
    {
      icon: BluetoothConnectedIcon,
      accent: theme.settingsIcon.automation,
      label: 'Automation',
      route: routes.settingsAutomation,
    },
    {
      icon: WatchIcon,
      accent: theme.settingsIcon.watch,
      label: 'Watch',
      route: routes.settingsWatch,
    },
  ],
  [
    {
      icon: MapTrifoldIcon,
      accent: theme.settingsIcon.map,
      label: 'Map',
      route: routes.settingsMap,
    },
    {
      icon: EngineIcon,
      accent: theme.settingsIcon.diagnostics,
      label: 'Diagnostics',
      route: routes.settingsDiagnostics,
    },
    {
      icon: ClockCounterClockwiseIcon,
      accent: theme.settingsIcon.filters,
      label: 'History',
      route: routes.settingsHistory,
    },
    {
      icon: AccessoryIcon,
      accent: theme.palette.teal.color,
      label: 'Accessories',
      route: routes.accessories,
    },
  ],
]

interface SettingsShortcutGridProps {
  onSelect: (route: Href) => void
}

export function SettingsShortcutGrid({ onSelect }: SettingsShortcutGridProps) {
  const neutral = useResolvedNeutralColors()
  const secondarySurface = useResolvedSecondaryWidgetSurface()
  const pressedSurface = useResolvedSecondaryWidgetPressed()

  return (
    <View style={[styles.card, secondarySurface]}>
      {SHORTCUT_ROWS.map((row, rowIndex) => (
        <Fragment key={rowIndex}>
          {rowIndex > 0 ? (
            <View style={[styles.rowDivider, { backgroundColor: neutral.border }]} />
          ) : null}
          <View style={styles.row}>
            {row.map((shortcut, colIndex) => {
              const ShortcutIcon = shortcut.icon
              return (
                <Fragment key={shortcut.label}>
                  {colIndex > 0 ? (
                    <View style={[styles.colDivider, { backgroundColor: neutral.border }]} />
                  ) : null}
                  <Pressable
                    style={({ pressed }) => [styles.cell, pressed && pressedSurface]}
                    onPress={() => onSelect(shortcut.route)}
                    accessibilityRole="button"
                    accessibilityLabel={shortcut.label}
                  >
                    <ShortcutIcon size={22} color={shortcut.accent} weight="duotone" />
                    <Text
                      style={styles.cellLabel}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.85}
                    >
                      {shortcut.label}
                    </Text>
                  </Pressable>
                </Fragment>
              )
            })}
          </View>
        </Fragment>
      ))}
      <View style={[styles.rowDivider, { backgroundColor: neutral.border }]} />
      <Pressable
        style={({ pressed }) => [styles.footer, pressed && pressedSurface]}
        onPress={() => onSelect(routes.settings)}
        accessibilityRole="button"
        accessibilityLabel="All settings"
      >
        <SquaresFourIcon size={20} color={neutral.textSecondary} weight="duotone" />
        <Text style={styles.footerLabel}>All settings</Text>
        <CaretRightIcon size={16} color={neutral.textMuted} weight="bold" />
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  cell: {
    flex: 1,
    minHeight: 72,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 2,
  },
  cellLabel: {
    color: theme.neutral.textPrimary,
    fontSize: 11.5,
    fontWeight: '700',
  },
  colDivider: {
    width: StyleSheet.hairlineWidth,
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    paddingLeft: 16,
    paddingRight: 12,
  },
  footerLabel: {
    flex: 1,
    color: theme.neutral.textPrimary,
    fontSize: 14,
    fontWeight: '700',
  },
})
