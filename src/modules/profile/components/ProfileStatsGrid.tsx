import { StyleSheet, View } from 'react-native'

import { CaretRightIcon } from 'phosphor-react-native'

import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { theme } from '@/constants/theme'
import type { ProfileStatItem } from '@/modules/profile/hooks/useProfileStatItems'

interface ProfileStatsGridProps {
  items: (Omit<ProfileStatItem, 'key'> & { key: string })[]
  emphasis?: boolean
  columns?: 2 | 3 | 4
  testID?: string
}

export function ProfileStatsGrid({
  items,
  emphasis = false,
  columns = 2,
  testID,
}: ProfileStatsGridProps) {
  return (
    <View style={[styles.grid, columns === 4 && styles.gridFourth]} testID={testID}>
      {items.map((item) => {
        const ItemIcon = item.icon
        return (
          <Touchable
            key={item.key}
            disabled={item.onPress == null}
            onPress={item.onPress}
            accessibilityRole={item.onPress ? 'button' : 'none'}
            testID={item.onPress ? `profile-stat-${item.key}` : undefined}
            style={[
              styles.cell,
              columns === 3 && styles.cellThird,
              columns === 4 && styles.cellFourth,
              emphasis && styles.cellEmphasis,
            ]}
          >
            <ItemIcon
              size={columns === 4 ? 14 : emphasis ? 16 : 18}
              color={item.accent}
              weight="duotone"
            />
            <Text
              style={[
                styles.value,
                emphasis && styles.valueEmphasis,
                columns === 3 && styles.valueThird,
                columns === 4 && styles.valueFourth,
                item.valueColor && { color: item.valueColor },
              ]}
              numberOfLines={columns > 2 ? 1 : undefined}
              adjustsFontSizeToFit={columns > 2}
              minimumFontScale={0.75}
            >
              {item.value}
            </Text>
            <View style={styles.labelRow}>
              <Text
                variant={columns === 4 ? 'micro' : 'caption'}
                tone="muted"
                weight="600"
                style={styles.label}
                numberOfLines={columns > 2 ? 1 : undefined}
              >
                {item.label}
              </Text>
              {item.onPress ? (
                <CaretRightIcon
                  size={columns === 4 ? 10 : 11}
                  color={theme.neutral.textMuted}
                  weight="bold"
                />
              ) : null}
            </View>
          </Touchable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginHorizontal: -6,
  },
  gridFourth: {
    marginHorizontal: -3,
  },
  cell: {
    width: '50%',
    minWidth: 0,
    paddingVertical: 10,
    paddingHorizontal: 6,
  },
  cellThird: {
    width: '33.333%',
  },
  cellFourth: {
    width: '25%',
    paddingHorizontal: 3,
  },
  cellEmphasis: {
    paddingVertical: 6,
  },
  value: {
    fontSize: 18,
    fontWeight: '700',
    marginTop: theme.space.xs,
  },
  valueEmphasis: {
    fontSize: 20,
    marginTop: 2,
  },
  valueThird: {
    fontSize: 17,
  },
  valueFourth: {
    fontSize: 15,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  label: {
    flexShrink: 1,
  },
})
