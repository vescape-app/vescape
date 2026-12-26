import { StyleSheet, View } from 'react-native'
import { SlidersHorizontalIcon, type Icon } from 'phosphor-react-native'

import { Placeholder } from '@/components/base/Placeholder'
import { SectionHeader } from '@/components/base/SectionHeader'
import { Text } from '@/components/base/Text'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme } from '@/constants/theme'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import {
  useBoardConfigFields,
  useBoardConfigValuesStore,
} from '@/modules/board/store/boardConfigValuesStore'
import type { ConfigRow } from '@/modules/board/lib/boardConfigReadout'

export interface BoardConfigSectionValues {
  freshness: 'fresh' | 'last-known'
  values: Record<string, number | boolean | undefined>
}

export function BoardConfigSection({
  title = 'Board config',
  titleIcon,
  rows,
  values: override,
  empty = 'No config read from this board yet. Connect it to read its setup.',
  error,
  boardId,
  showFreshness = true,
  showDescriptions = false,
  variant = 'plain',
}: {
  boardId?: string
  showFreshness?: boolean
  showDescriptions?: boolean
  variant?: 'plain' | 'card'
  title?: string
  titleIcon?: Icon
  rows: ConfigRow<string>[]
  values?: BoardConfigSectionValues | null
  empty?: string
  error?: string | null
}) {
  const refloat = useBoardConfigFields(boardId)
  const refloatError = useBoardConfigValuesStore((state) => state.error)
  const { temperatureUnit } = useUserPreferences()
  const values = override === undefined ? refloat : override
  const resolvedError = error ?? (override === undefined ? refloatError : null)
  const isCard = variant === 'card'
  const described = showDescriptions || isCard

  const renderRows = () => {
    if (values == null) {
      return (
        <Placeholder
          icon={SlidersHorizontalIcon}
          description={resolvedError ?? empty}
          style={styles.empty}
        />
      )
    }
    return rows.map((row) => {
      const value = values.values[row.id]
      const description = showDescriptions ? row.description : undefined
      const note = description ?? row.note?.(value)
      return (
        <View key={row.id} style={isCard ? styles.cardRow : styles.row}>
          <View style={styles.rowTop}>
            <Text
              variant="body"
              tone={described ? 'primary' : 'secondary'}
              weight={described ? '600' : '500'}
              style={styles.label}
            >
              {row.label}
            </Text>
            <Text variant="body" weight="600" tone={isCard ? 'secondary' : 'primary'}>
              {row.format(value, { temperatureUnit })}
            </Text>
          </View>
          {note ? (
            <Text
              variant="note"
              tone={description ? 'muted' : 'dim'}
              numberOfLines={isCard ? 2 : undefined}
            >
              {note}
              {!isCard && showDescriptions && row.recommended ? (
                <Text tone="secondary">{` (recommended ${row.recommended})`}</Text>
              ) : null}
            </Text>
          ) : null}
          {!isCard && showDescriptions && row.when ? (
            <Text variant="note" tone="muted" style={styles.whenText}>
              <Text tone="secondary">When: </Text>
              {row.when}
            </Text>
          ) : null}
        </View>
      )
    })
  }

  if (isCard) {
    return (
      <View style={styles.cardSection}>
        <SettingsSectionTitle icon={titleIcon}>{title}</SettingsSectionTitle>
        <SettingsCard>{renderRows()}</SettingsCard>
      </View>
    )
  }

  return (
    <View style={styles.section}>
      <SectionHeader
        icon={titleIcon ?? SlidersHorizontalIcon}
        color={theme.palette.sky.color}
        title={title}
        right={
          showFreshness && values?.freshness === 'last-known' ? (
            <Text variant="hint" tone="dim">
              Last known
            </Text>
          ) : null
        }
      />
      <View style={styles.card}>{renderRows()}</View>
    </View>
  )
}

const styles = StyleSheet.create({
  section: {
    gap: 10,
  },
  cardSection: {
    gap: 6,
  },
  card: {
    gap: 2,
  },
  row: {
    paddingVertical: 7,
    gap: 2,
  },
  cardRow: {
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 3,
  },
  rowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  label: {
    flex: 1,
  },
  whenText: {
    marginTop: 6,
  },
  empty: {
    flex: 0,
    paddingVertical: 24,
  },
})
