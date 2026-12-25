import { useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { CaretRightIcon, ChartLineUpIcon, WarningCircleIcon } from 'phosphor-react-native'

import { Placeholder } from '@/components/base/Placeholder'
import { Text } from '@/components/base/Text'
import { UnderlineTabs, type UnderlineTab } from '@/components/widgets/UnderlineTabs'
import { useResolvedSecondaryWidgetSurface } from '@/components/widgets/widgetSurface'
import { interaction, theme } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import {
  useProfileStatItems,
  type OpenRecordRide,
  type ProfileStatKey,
} from '@/modules/profile/hooks/useProfileStatItems'
import { ProfileStatsGrid } from '@/modules/profile/components/ProfileStatsGrid'
import { useProfileStats } from '@/modules/profile/hooks/useProfileStats'
import { formatMonthLabel } from '@/modules/profile/lib/profileStats'

type Scope = 'today' | 'total' | 'month'

const CARD_PADDING = 14

const SUMMARY_KEYS: ProfileStatKey[] = ['topSpeed', 'distance', 'longestRide', 'rides']
const TODAY_KEYS: ProfileStatKey[] = [
  'topSpeed',
  'distance',
  'rideTime',
  'avgSpeed',
  'used',
  'regen',
]

interface ProfileStatsSummaryProps {
  active?: boolean
  recording: boolean
  action?: ReactNode
  onOpenDetails: () => void
  onOpenRecordRide?: OpenRecordRide
}

export function ProfileStatsSummary({
  active = true,
  recording,
  action,
  onOpenDetails,
  onOpenRecordRide,
}: ProfileStatsSummaryProps) {
  const { total, monthly, today, selectedMonth, loading, error, empty } = useProfileStats(active)
  const surface = useResolvedSecondaryWidgetSurface()
  const neutral = useResolvedNeutralColors()
  const [picked, setPicked] = useState<Scope | null>(null)
  const options: UnderlineTab<Scope>[] =
    today.rideCount > 0 || recording
      ? [
          {
            value: 'today',
            label: 'Ride today',
            dot: recording ? theme.status.error.color : theme.palette.green.color,
          },
          { value: 'total', label: 'All time' },
        ]
      : [
          { value: 'total', label: 'All time' },
          { value: 'month', label: formatMonthLabel(selectedMonth) },
        ]
  const scope = options.find((option) => option.value === picked)?.value ?? options[0].value
  const stats = { today, total, month: monthly }[scope]
  const items = useProfileStatItems(
    stats,
    scope === 'today' ? TODAY_KEYS : SUMMARY_KEYS,
    onOpenRecordRide,
  )

  return (
    <View
      style={[surface, styles.card]}
      testID="profile-stats-summary"
      accessibilityState={{ busy: loading }}
    >
      <UnderlineTabs<Scope>
        bleed={CARD_PADDING}
        tabs={options}
        value={scope}
        onChange={setPicked}
        trailing={action}
      />
      <View style={styles.body}>
        {!loading && error ? (
          <Placeholder
            icon={WarningCircleIcon}
            description="Could not load riding totals. Restart the app to try again"
            style={styles.empty}
          />
        ) : !loading && empty ? (
          <Placeholder
            icon={ChartLineUpIcon}
            description="Record a ride and your totals appear here"
            style={styles.empty}
          />
        ) : (
          <ProfileStatsGrid items={items} emphasis columns={scope === 'today' ? 3 : 4} />
        )}
      </View>
      <Pressable
        testID="history-stats-details"
        accessibilityRole="button"
        accessibilityLabel="All statistics"
        android_ripple={interaction.ripple}
        onPress={onOpenDetails}
        style={({ pressed }) => [
          styles.footer,
          { borderTopColor: theme.alpha(neutral.border, 0.6) },
          pressed && styles.pressed,
        ]}
      >
        <Text style={styles.footerLabel}>All statistics</Text>
        <CaretRightIcon size={14} color={theme.neutral.textMuted} weight="bold" />
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    padding: CARD_PADDING,
    gap: 12,
    overflow: 'hidden',
  },
  empty: {
    paddingVertical: 12,
  },
  body: {
    minHeight: 72,
    justifyContent: 'center',
  },
  footer: {
    height: 44,
    marginHorizontal: -CARD_PADDING,
    marginBottom: -CARD_PADDING,
    paddingHorizontal: CARD_PADDING,
    borderTopWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  footerLabel: {
    color: theme.neutral.textSecondary,
    fontSize: 13,
    fontWeight: '700',
  },
  pressed: { opacity: interaction.pressedOpacity },
})
