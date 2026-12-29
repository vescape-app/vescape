import { useAccentColor } from '@/components/controls/accent'
import {
  ExpandableCircleMenu,
  type ExpandableCircleMenuSize,
} from '@/components/controls/ExpandableCircleMenu'
import { useSurfaceColors } from '@/components/controls/surface'
import { useMapServicesStore } from '@/modules/map/store/mapServicesStore'
import { useResolvedAccentColors, useThemeStore } from '@/hooks/useTheme'
import { MAP_STYLES, type MapStyleKey } from '@/modules/map/constants/mapStyles'
import { theme } from '@/constants/theme'

interface MapStyleSwitchProps {
  activeKey: MapStyleKey
  expanded: boolean
  size?: ExpandableCircleMenuSize
  onToggle: () => void
  onSelect: (key: MapStyleKey) => void
}

export function MapStyleSwitch({
  activeKey,
  expanded,
  size = 'md',
  onToggle,
  onSelect,
}: MapStyleSwitchProps) {
  const accents = useResolvedAccentColors()
  const light = useThemeStore((state) => state.resolvedTheme === 'light')
  const mapyConfigured = useMapServicesStore((state) => state.mapyTileUrlTemplate != null)
  const activeForeground = useAccentColor('sky', 'icon', 'control')
  const inactiveLightForeground = useAccentColor('sky', 'icon', 'neutral')
  const controlSurface = useSurfaceColors('control')
  const iconSize = size === 'sm' ? 18 : 21
  const availableStyles = mapyConfigured
    ? MAP_STYLES
    : MAP_STYLES.filter((style) => style.key !== 'mapy')
  const effectiveActiveKey =
    activeKey === 'mapy' && !mapyConfigured
      ? MAP_STYLES[0].key
      : activeKey === 'outdoors'
        ? 'onedark'
        : activeKey
  const activeStyle =
    availableStyles.find((style) => style.key === effectiveActiveKey) ?? MAP_STYLES[0]
  const options = availableStyles.map((style) => ({
    key: style.key,
    label: style.label,
    icon: (
      <style.Icon
        size={iconSize}
        color={
          effectiveActiveKey === style.key
            ? activeForeground
            : light
              ? inactiveLightForeground
              : controlSurface.icon
        }
        weight={effectiveActiveKey === style.key ? 'fill' : 'bold'}
      />
    ),
  }))

  return (
    <ExpandableCircleMenu
      activeKey={effectiveActiveKey}
      activeIcon={<activeStyle.Icon size={iconSize} color={activeForeground} weight="fill" />}
      activeColor={theme.palette.sky.color}
      activeBackground={theme.alpha(accents.sky.color, 0.12)}
      collapsedAccessibilityLabel={`Basemap: ${activeStyle.label}`}
      expanded={expanded}
      variant="lightTabs"
      size={size}
      options={options}
      onToggle={onToggle}
      onSelect={onSelect}
    />
  )
}
