import { ShieldCheckIcon } from 'phosphor-react-native'
import { Pressable, StyleSheet, View } from 'react-native'

import { Text } from '@/components/base/Text'
import { Switch } from '@/components/controls/Switch'
import { Slider } from '@/components/forms/Slider'
import { theme } from '@/constants/theme'
import type { DistanceUnit } from '@/helpers/units'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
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
  const neutral = useResolvedNeutralColors()
  return (
    <View
      style={[
        styles.privacyCard,
        {
          backgroundColor: theme.alpha(neutral.bg, 0.4),
          borderColor: enabled
            ? theme.palette.green.border
            : theme.alpha(neutral.textSecondary, 0.3),
        },
      ]}
    >
      <Pressable
        testID="place-editor-privacy-toggle"
        accessibilityRole="switch"
        accessibilityState={{ checked: enabled }}
        style={styles.toggleRow}
        onPress={() => onToggle(!enabled)}
      >
        <ShieldCheckIcon
          size={20}
          color={enabled ? theme.palette.green.color : neutral.textMuted}
          weight="duotone"
        />
        <View style={styles.toggleBody}>
          <Text style={styles.toggleLabel}>Privacy zone</Text>
          <Text style={[styles.toggleHint, { color: neutral.textMuted }]}>
            Skips recording and hides you on Public Ride
          </Text>
        </View>
        <View pointerEvents="none">
          <Switch value={enabled} onValueChange={onToggle} accent={theme.palette.green.color} />
        </View>
      </Pressable>

      {enabled ? (
        <View style={styles.sliderSection}>
          <View style={styles.sliderHeader}>
            <Text style={[styles.sliderLabel, { color: neutral.textSecondary }]}>Radius</Text>
            <Text testID="place-editor-radius-value" style={styles.radiusValue}>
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
            <Text style={[styles.sliderTickText, { color: neutral.textMuted }]}>
              {formatPrivacyRadius(MIN_PRIVACY_RADIUS_METERS, distanceUnit)}
            </Text>
            <Text style={[styles.sliderTickText, { color: neutral.textMuted }]}>
              {formatPrivacyRadius(MAX_PRIVACY_RADIUS_METERS, distanceUnit)}
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  privacyCard: {
    borderRadius: 14,
    borderCurve: 'continuous',
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  toggleBody: {
    flex: 1,
    gap: 2,
  },
  toggleLabel: {
    color: theme.neutral.textPrimary,
    fontSize: 14,
    fontWeight: '700',
  },
  toggleHint: {
    fontSize: 12,
    fontWeight: '500',
  },
  sliderSection: {
    gap: 2,
  },
  sliderHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sliderLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  radiusValue: {
    fontFamily: theme.mono('700'),
    fontSize: 13,
    color: theme.palette.green.text,
  },
  sliderTicks: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: -4,
  },
  sliderTickText: {
    fontSize: 11,
    fontWeight: '500',
  },
})
