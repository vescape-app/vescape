import {
  BookmarkSimpleIcon,
  GlobeIcon,
  LockSimpleIcon,
  NavigationArrowIcon,
  PlusIcon,
  type Icon,
} from 'phosphor-react-native'
import { StyleSheet, View } from 'react-native'
import type { MapPointCategory } from 'vescape-core'

import { Button } from '@/components/base/Button'
import { IconButton } from '@/components/base/IconButton'
import { Text } from '@/components/base/Text'
import { theme, type ThemeColor } from '@/constants/theme'
import { MapSheet, MapSheetIcon, MapSheetTitle } from '@/modules/map-points/components/MapSheet'
import { getMapPointKindIcon } from '@/modules/map-points/constants/mapPointIcons'
import {
  MAP_POINT_CATEGORY_OPTIONS,
  getMapPointKindColor,
} from '@/modules/map-points/constants/mapPoints'

export function MapPointAddMenu({
  bottom,
  sheetBottom,
  open,
  navigationColor,
  onToggle,
  onSelectCategory,
  onSavePlace,
  onSelectNavigationPoint,
}: {
  bottom: number
  sheetBottom: number
  open: boolean
  navigationColor: ThemeColor
  onToggle: () => void
  onSelectCategory: (category: MapPointCategory) => void
  onSavePlace: () => void
  onSelectNavigationPoint: () => void
}) {
  if (!open) {
    return (
      <IconButton
        icon={PlusIcon}
        size="lg"
        testID="map-add-button"
        accessibilityLabel="Add to map"
        onPress={onToggle}
        style={[styles.addButton, { bottom }]}
      />
    )
  }

  return (
    <MapSheet
      bottom={sheetBottom}
      icon={
        <MapSheetIcon
          icon={PlusIcon}
          color={theme.palette.cyan.color}
          iconColor={theme.palette.cyan.text}
          weight="bold"
        />
      }
      header={<MapSheetTitle>Add here</MapSheetTitle>}
      closeLabel="Close"
      onClose={onToggle}
    >
      <View style={styles.sections}>
        <View style={styles.section}>
          <SectionLabel icon={GlobeIcon} label="Public spots" />
          <View style={styles.buttons}>
            {MAP_POINT_CATEGORY_OPTIONS.map(({ kind, label }) => (
              <Button
                key={kind}
                size="lg"
                label={label}
                icon={getMapPointKindIcon(kind)}
                iconWeight="duotone"
                accent={getMapPointKindColor(kind)}
                onPress={() => onSelectCategory(kind)}
                style={styles.categoryButton}
              />
            ))}
          </View>
        </View>
        <View style={styles.section}>
          <SectionLabel icon={LockSimpleIcon} label="Just for you" />
          <View style={styles.buttons}>
            <Button
              size="lg"
              variant="success"
              label="Save place"
              icon={BookmarkSimpleIcon}
              accessibilityLabel="Save place at map center"
              testID="map-add-save-place"
              onPress={onSavePlace}
              style={styles.privateButton}
            />
            <Button
              size="lg"
              label="Navigate"
              icon={NavigationArrowIcon}
              accent={navigationColor}
              accessibilityLabel="Navigate to map center"
              onPress={onSelectNavigationPoint}
              style={styles.privateButton}
            />
          </View>
        </View>
      </View>
    </MapSheet>
  )
}

function SectionLabel({ icon: IconComponent, label }: { icon: Icon; label: string }) {
  return (
    <View style={styles.sectionLabel}>
      <IconComponent size={14} color={theme.neutral.textMuted} weight="duotone" />
      <Text variant="section">{label}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  addButton: {
    position: 'absolute',
    right: 12,
    zIndex: 31,
  },
  sections: {
    gap: 20,
  },
  section: {
    gap: 10,
  },
  buttons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  categoryButton: {
    flexGrow: 1,
    flexBasis: '30%',
    paddingHorizontal: 0,
  },
  privateButton: {
    flex: 1,
    paddingHorizontal: 8,
  },
  sectionLabel: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 4,
  },
})
