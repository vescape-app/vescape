import type { TrioIcons } from '@/components/base/IconTrio'
import { PageScrollView } from '@/components/base/PageScrollView'
import { StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import {
  SignpostIcon,
  ImageSquareIcon,
  MapPinIcon,
  MapTrifoldIcon,
  PaletteIcon,
  SlidersHorizontalIcon,
} from 'phosphor-react-native'
import { useShallow } from 'zustand/react/shallow'
import { NAVIGATION_REROUTE_DISTANCE } from 'vescape-core'

import { IconHero } from '@/components/settings/IconHero'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { Switch } from '@/components/controls/Switch'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { Stepper } from '@/components/forms/Stepper'
import { lengthFromMeters, lengthInputToMeters, lengthUnit } from '@/helpers/units'
import { theme } from '@/constants/theme'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'

const { minMeters, maxMeters } = NAVIGATION_REROUTE_DISTANCE

const MAP_ICONS: TrioIcons = [
  { icon: MapPinIcon, accent: 'amber' },
  { icon: MapTrifoldIcon, accent: 'green' },
  { icon: ImageSquareIcon, accent: 'sky' },
]

export default function MapSettingsScreen() {
  const {
    navigationRerouteDistanceMeters,
    distanceUnit,
    satelliteOverlayEnabled,
    satelliteImageryOpacity,
    satelliteMapImageryOpacity,
    satelliteImagerySaturation,
    hideTelemetryMapDetails,
    set,
  } = useSettingsStore(
    useShallow((s) => ({
      navigationRerouteDistanceMeters: s.navigationRerouteDistanceMeters,
      distanceUnit: s.distanceUnit,
      satelliteOverlayEnabled: s.satelliteOverlayEnabled,
      satelliteImageryOpacity: s.satelliteImageryOpacity,
      satelliteMapImageryOpacity: s.satelliteMapImageryOpacity,
      satelliteImagerySaturation: s.satelliteImagerySaturation,
      hideTelemetryMapDetails: s.hideTelemetryMapDetails,
      set: s.set,
    })),
  )
  const satelliteOpacityPercent = Math.round(satelliteImageryOpacity * 100)
  const satelliteMapOpacityPercent = Math.round(satelliteMapImageryOpacity * 100)
  const satelliteDesaturationPercent = Math.round(-satelliteImagerySaturation * 100)

  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icons={MAP_ICONS}
          description="Choose what the map shows, when routes recalculate, and how satellite imagery looks."
        />

        <SettingsSectionTitle>General</SettingsSectionTitle>
        <SettingsCard>
          <SettingsRow
            focusId="hide-telemetry-map-details"
            icon={MapPinIcon}
            iconColor={theme.palette.amber.color}
            label="Hide telemetry map details"
            hint="Hides POIs, transit stops, and district/town labels on the home map while keeping cities and roads visible. Explore always shows full detail."
            right={
              <Switch
                value={hideTelemetryMapDetails}
                onValueChange={(enabled) => void set('hideTelemetryMapDetails', enabled)}
              />
            }
          />
        </SettingsCard>

        <SettingsSectionTitle>Navigation</SettingsSectionTitle>
        <SettingsCard>
          <SettingsRow
            focusId="recalculate-beyond"
            icon={SignpostIcon}
            iconColor={theme.palette.blue.color}
            label="Recalculate beyond"
            hint="Distance from the path before finding a new way to your Direction Point"
            right={
              <Stepper
                value={Math.round(lengthFromMeters(navigationRerouteDistanceMeters, distanceUnit))}
                unit={lengthUnit(distanceUnit)}
                min={Math.ceil(lengthFromMeters(minMeters, distanceUnit))}
                max={Math.floor(lengthFromMeters(maxMeters, distanceUnit))}
                step={distanceUnit === 'mi' ? 25 : 10}
                onChange={(value) =>
                  void set(
                    'navigationRerouteDistanceMeters',
                    lengthInputToMeters(
                      value,
                      navigationRerouteDistanceMeters,
                      distanceUnit,
                      minMeters,
                      maxMeters,
                    ),
                  )
                }
              />
            }
          />
        </SettingsCard>
        <SettingsSectionTitle>Satellite view</SettingsSectionTitle>
        <SettingsCard>
          <SettingsRow
            focusId="satellite-overlay"
            icon={ImageSquareIcon}
            iconColor={theme.palette.sky.color}
            label="Satellite overlay"
            hint="Use toned satellite imagery with roads and labels"
            right={
              <Switch
                value={satelliteOverlayEnabled}
                onValueChange={(enabled) => void set('satelliteOverlayEnabled', enabled)}
              />
            }
          />
          {satelliteOverlayEnabled ? (
            <>
              <SettingsRow
                focusId="home-image-opacity"
                icon={SlidersHorizontalIcon}
                iconColor={theme.palette.sky.color}
                label="Home image opacity"
                hint="Maximum for the home map; theme and daylight may dim it"
                right={
                  <Stepper
                    value={satelliteOpacityPercent}
                    unit="%"
                    min={10}
                    max={100}
                    step={5}
                    onChange={(nextPercent) => {
                      const percent = Math.min(100, Math.max(10, nextPercent))
                      void set('satelliteImageryOpacity', percent / 100)
                    }}
                  />
                }
              />
              <SettingsRow
                focusId="explore-image-opacity"
                icon={MapTrifoldIcon}
                iconColor={theme.palette.sky.color}
                label="Explore image opacity"
                hint="Maximum in Explore; theme and daylight may dim it"
                right={
                  <Stepper
                    value={satelliteMapOpacityPercent}
                    unit="%"
                    min={10}
                    max={100}
                    step={5}
                    onChange={(nextPercent) => {
                      const percent = Math.min(100, Math.max(10, nextPercent))
                      void set('satelliteMapImageryOpacity', percent / 100)
                    }}
                  />
                }
              />
              <SettingsRow
                focusId="satellite-desaturation"
                icon={PaletteIcon}
                iconColor={theme.palette.sky.color}
                label="Satellite desaturation"
                hint="Base home-map value; night adaptation can desaturate further"
                right={
                  <Stepper
                    value={satelliteDesaturationPercent}
                    unit="%"
                    min={0}
                    max={100}
                    step={5}
                    onChange={(nextPercent) => {
                      const percent = Math.min(100, Math.max(0, nextPercent))
                      void set('satelliteImagerySaturation', -percent / 100)
                    }}
                  />
                }
              />
            </>
          ) : null}
        </SettingsCard>
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.neutral.bg,
  },
  content: {
    padding: 16,
    gap: 8,
  },
})
