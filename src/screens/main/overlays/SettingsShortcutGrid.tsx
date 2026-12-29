import { Fragment } from 'react'
import { StyleSheet, View } from 'react-native'
import type { Href } from 'expo-router'
import {
  BluetoothConnectedIcon,
  BookmarkSimpleIcon,
  EngineIcon,
  SpeakerHighIcon,
  SquaresFourIcon,
  WatchIcon,
  type Icon,
} from 'phosphor-react-native'

import { ListRow } from '@/components/base/ListRow'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { useResolvedSecondaryWidgetSurface } from '@/components/widgets/widgetSurface'
import { theme, type ThemeColor } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'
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
      accent: theme.settingsIcon.places,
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
  ],
  [
    {
      icon: WatchIcon,
      accent: theme.settingsIcon.watch,
      label: 'Watch',
      route: routes.settingsWatch,
    },
    {
      icon: EngineIcon,
      accent: theme.settingsIcon.diagnostics,
      label: 'Diagnostics',
      route: routes.settingsDiagnostics,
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
  const styles = useStyles()
  const secondarySurface = useResolvedSecondaryWidgetSurface()

  return (
    <View style={[styles.card, secondarySurface]}>
      {SHORTCUT_ROWS.map((row, rowIndex) => (
        <Fragment key={rowIndex}>
          {rowIndex > 0 ? <View style={styles.rowDivider} /> : null}
          <View style={styles.row}>
            {row.map((shortcut, colIndex) => {
              const ShortcutIcon = shortcut.icon
              return (
                <Fragment key={shortcut.label}>
                  {colIndex > 0 ? <View style={styles.colDivider} /> : null}
                  <Touchable
                    feedback="row"
                    style={styles.cell}
                    onPress={() => onSelect(shortcut.route)}
                    accessibilityLabel={shortcut.label}
                  >
                    <ShortcutIcon size={22} color={shortcut.accent} weight="duotone" />
                    <Text
                      variant="hint"
                      weight="700"
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.85}
                    >
                      {shortcut.label}
                    </Text>
                  </Touchable>
                </Fragment>
              )
            })}
          </View>
        </Fragment>
      ))}
      <View style={styles.rowDivider} />
      <ListRow
        density="compact"
        testID="settings-all"
        icon={SquaresFourIcon}
        label="All settings"
        onPress={() => onSelect(routes.settings)}
      />
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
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
  colDivider: {
    width: StyleSheet.hairlineWidth,
    backgroundColor: t.neutral.border,
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: t.neutral.border,
  },
}))
