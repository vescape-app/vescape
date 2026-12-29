import { ShieldCheckIcon } from 'phosphor-react-native'
import { View } from 'react-native'

import { ListRow } from '@/components/base/ListRow'
import { Text } from '@/components/base/Text'
import { Slider } from '@/components/forms/Slider'
import { theme } from '@/constants/theme'
import type { DistanceUnit } from '@/helpers/units'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import {
  MAX_PRIVACY_RADIUS_METERS,
  MIN_PRIVACY_RADIUS_METERS,
  PRIVACY_RADIUS_STEPS,
  formatPrivacyRadius,
} from '@/modules/map/lib/placeRadius'

export function PlacePrivacyCard({
  enabled,
  radiusMeters,
  sliderIndex,
  distanceUnit,
  onToggle,
  onSliderChange,
}: {
  enabled: boolean
  radiusMeters: number
  sliderIndex: number
  distanceUnit: DistanceUnit
  onToggle: (enabled: boolean) => void
  onSliderChange: (index: number) => void
}) {
  const styles = useStyles()
  return (
    <View style={[styles.card, enabled && styles.enabledCard]}>
      <ListRow
        density="compact"
        control="switch"
        icon={ShieldCheckIcon}
        iconColor={enabled ? theme.palette.green.color : undefined}
        label="Privacy zone"
        hint="Skips recording and hides you on Public Ride"
        checked={enabled}
        testID="place-editor-privacy-toggle"
        onPress={() => onToggle(!enabled)}
      />

      {enabled ? (
        <View style={styles.sliderSection}>
          <View style={styles.sliderHeader}>
            <Text variant="hint" tone="secondary" weight="600">
              Radius
            </Text>
            <Text
              testID="place-editor-radius-value"
              variant="detail"
              tone="green"
              weight="700"
              mono
            >
              {formatPrivacyRadius(radiusMeters, distanceUnit)}
            </Text>
          </View>
          <Slider
            value={sliderIndex}
            min={0}
            max={PRIVACY_RADIUS_STEPS.length - 1}
            step={1}
            accent={theme.palette.green.color}
            onChange={onSliderChange}
            accessibilityLabel="Privacy zone radius"
            testID="place-editor-radius-slider"
          />
          <View style={styles.sliderTicks}>
            <Text variant="caption" tone="muted">
              {formatPrivacyRadius(MIN_PRIVACY_RADIUS_METERS, distanceUnit)}
            </Text>
            <Text variant="caption" tone="muted">
              {formatPrivacyRadius(MAX_PRIVACY_RADIUS_METERS, distanceUnit)}
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
  card: {
    borderRadius: theme.radius.md,
    borderCurve: 'continuous',
    borderWidth: 1,
    padding: theme.space.xs,
    backgroundColor: t.alpha(t.neutral.bg, 0.4),
    borderColor: t.alpha(t.neutral.textSecondary, 0.3),
  },
  enabledCard: {
    borderColor: t.palette.green.border,
  },
  sliderSection: {
    gap: 2,
    padding: theme.space.sm,
  },
  sliderHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sliderTicks: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: -4,
  },
}))
