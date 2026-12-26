import { StyleSheet, View } from 'react-native'
import type { SharedValue } from 'react-native-reanimated'

import { Touchable } from '@/components/base/Touchable'
import { MapOrientationSelector } from '@/modules/map/components/MapOrientationSelector'
import { MapStyleSwitch } from '@/modules/map/components/MapStyleSwitch'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import type { MapRef } from '@/screens/main/mainMode'
import { useMainScreenStore } from '@/screens/main/mainScreenStore'

export function MapControls({ mapRef, heading }: { mapRef: MapRef; heading: SharedValue<number> }) {
  const mode = useMainScreenStore((s) => s.mode)
  const openPanel = useMainScreenStore((s) => s.mapPanel?.kind)
  const toggleMapSelector = useMainScreenStore((s) => s.toggleMapSelector)
  const dismissTransientPanel = useMainScreenStore((s) => s.dismissTransientPanel)
  const mapStyleKey = useSettingsStore((s) => s.mapStyleKey)
  const mapOrientationMode = useSettingsStore((s) => s.mapOrientationMode)
  const setSetting = useSettingsStore((s) => s.set)
  const showNavigationSelector = mode !== 'history' && mode !== 'weather' && mode !== 'legalLimits'
  const navigationExpanded = showNavigationSelector && openPanel === 'navigation'
  const styleExpanded = openPanel === 'style'
  const selectorOpen = navigationExpanded || styleExpanded

  return (
    <View pointerEvents="box-none" style={styles.mapControlsLayer}>
      {selectorOpen ? (
        <Touchable
          feedback="none"
          accessibilityLabel="Close map selector"
          style={styles.mapSelectorDismissLayer}
          onPress={dismissTransientPanel}
        />
      ) : null}
      <View pointerEvents="box-none" style={styles.mapSelectors}>
        {showNavigationSelector ? (
          <MapOrientationSelector
            activeMode={mapOrientationMode}
            heading={heading}
            expanded={navigationExpanded}
            size="sm"
            onToggle={() => toggleMapSelector('navigation')}
            onSelect={(nextMode) => {
              if (mapOrientationMode === 'freeRotate' && nextMode !== 'freeRotate') {
                mapRef.current?.resetRotation()
              }
              void setSetting('mapOrientationMode', nextMode)
            }}
          />
        ) : null}
        <MapStyleSwitch
          activeKey={mapStyleKey}
          expanded={styleExpanded}
          size="sm"
          onToggle={() => toggleMapSelector('style')}
          onSelect={(key) => void setSetting('mapStyleKey', key)}
        />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  mapControlsLayer: {
    ...StyleSheet.absoluteFill,
    zIndex: 41,
  },
  mapSelectorDismissLayer: {
    ...StyleSheet.absoluteFill,
    zIndex: 1,
  },
  mapSelectors: {
    position: 'absolute',
    left: 12,
    top: '50%',
    marginTop: -42,
    zIndex: 30,
    alignItems: 'flex-start',
    gap: 8,
  },
})
