import { BookmarkSimpleIcon, FunnelIcon, type Icon } from 'phosphor-react-native'
import { View } from 'react-native'
import type { MapPointCategory } from 'vescape-core'

import { IconButton } from '@/components/base/IconButton'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { theme, type ThemeColor } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { getMapPointKindIcon } from '@/modules/map-points/constants/mapPointIcons'
import {
  MAP_POINT_CATEGORY_OPTIONS,
  getMapPointKindColor,
  getMapPointKindTextColor,
} from '@/modules/map-points/constants/mapPoints'

export function MapPointFilterMenu({
  bottom,
  open,
  hiddenCategories,
  onToggleMenu,
  onToggleCategory,
  placesVisible,
  onTogglePlaces,
}: {
  bottom: number
  open: boolean
  hiddenCategories: MapPointCategory[]
  onToggleMenu: () => void
  onToggleCategory: (category: MapPointCategory) => void
  placesVisible: boolean
  onTogglePlaces: () => void
}) {
  const styles = useStyles()
  return (
    <View style={[styles.anchor, { bottom }]}>
      {open ? (
        <View style={styles.menu}>
          <FilterRow
            icon={BookmarkSimpleIcon}
            color={theme.palette.green.color}
            iconColor={theme.palette.green.text}
            label="Places"
            visible={placesVisible}
            onPress={onTogglePlaces}
          />
          {MAP_POINT_CATEGORY_OPTIONS.map(({ kind, label }) => (
            <FilterRow
              key={kind}
              icon={getMapPointKindIcon(kind)}
              color={getMapPointKindColor(kind)}
              iconColor={getMapPointKindTextColor(kind)}
              label={label}
              visible={!hiddenCategories.includes(kind)}
              divided
              onPress={() => onToggleCategory(kind)}
            />
          ))}
        </View>
      ) : null}
      <IconButton
        icon={FunnelIcon}
        iconColor={open ? theme.palette.sky.text : undefined}
        size="lg"
        onPress={onToggleMenu}
        style={open ? styles.attachedButton : undefined}
      />
    </View>
  )
}

function FilterRow({
  icon: IconComponent,
  color,
  iconColor,
  label,
  visible,
  divided = false,
  onPress,
}: {
  icon: Icon
  color: ThemeColor
  iconColor: ThemeColor
  label: string
  visible: boolean
  divided?: boolean
  onPress: () => void
}) {
  const styles = useStyles()
  return (
    <Touchable
      accessibilityLabel={`${label} visibility`}
      checked={visible}
      style={styles.row}
      onPress={onPress}
    >
      {divided ? <View style={styles.divider} /> : null}
      <View style={[styles.icon, { borderColor: color }, !visible && styles.hidden]}>
        <IconComponent size={16} color={iconColor} weight="duotone" />
      </View>
      <Text variant="hint" weight="800" style={!visible && styles.hidden}>
        {label}
      </Text>
    </Touchable>
  )
}

const useStyles = createThemedStyles((t) => ({
  anchor: {
    position: 'absolute',
    left: 12,
    zIndex: 31,
    alignItems: 'flex-start',
  },
  menu: {
    minWidth: 178,
    borderRadius: 21,
    borderBottomLeftRadius: 5,
    overflow: 'hidden',
    backgroundColor: t.alpha(t.neutral.surfaceDeep, 0.85),
    borderWidth: 1,
    borderColor: t.alpha(t.neutral.textSecondary, 0.3),
  },
  row: {
    height: 42,
    paddingLeft: 5,
    paddingRight: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  hidden: {
    opacity: 0.38,
  },
  divider: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: 1,
    backgroundColor: t.alpha(t.neutral.textSecondary, 0.3),
  },
  icon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.neutral.surfaceDeep,
  },
  attachedButton: {
    backgroundColor: t.alpha(t.neutral.surfaceDeep, 0.85),
    borderColor: t.alpha(t.neutral.textSecondary, 0.3),
    borderTopLeftRadius: 5,
    borderTopRightRadius: 5,
    borderBottomLeftRadius: 27,
    borderBottomRightRadius: 27,
  },
}))
