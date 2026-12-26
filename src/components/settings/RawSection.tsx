import { useMemo } from 'react'
import { Share, StyleSheet, View } from 'react-native'
import { ExportIcon } from 'phosphor-react-native'

import { Button } from '@/components/base/Button'
import { Card } from '@/components/base/Card'
import { Text } from '@/components/base/Text'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme, type ThemeColor } from '@/constants/theme'
import { tokenizeJson, type JsonTokenType } from '@/helpers/jsonHighlight'
import { useResolvedNeutralColors } from '@/hooks/useTheme'

const TOKEN_COLORS: Record<JsonTokenType, ThemeColor> = {
  key: theme.palette.sky.light,
  string: theme.palette.green.light,
  number: theme.palette.amber.light,
  boolean: theme.palette.purple.thunder,
  null: theme.palette.red.light,
  punctuation: theme.neutral.textMuted,
  plain: theme.neutral.textSecondary,
}

interface RawSectionProps {
  title: string
  data: unknown
  exportName: string
  empty?: string
}

export function RawSection({ title, data, exportName, empty }: RawSectionProps) {
  const neutral = useResolvedNeutralColors()
  const entries =
    data && typeof data === 'object' ? Object.entries(data as Record<string, unknown>) : []

  const handleExport = () => {
    Share.share({ message: JSON.stringify(data, null, 2) }, { subject: `${exportName}.json` })
  }

  return (
    <>
      <View style={styles.sectionHeader}>
        <SettingsSectionTitle>{title}</SettingsSectionTitle>
        {entries.length > 0 ? (
          <Button
            label="Export JSON"
            variant="secondary"
            size="sm"
            icon={ExportIcon}
            onPress={handleExport}
          />
        ) : null}
      </View>
      <Card raised>
        {entries.length === 0 ? (
          <Text variant="detail" tone="dim" style={styles.emptyText}>
            {empty ?? 'No data'}
          </Text>
        ) : (
          entries.map(([key, value]) => {
            const isObject = value !== null && typeof value === 'object'
            return (
              <View
                key={key}
                style={[isObject ? styles.kvColumn : styles.kvRow, { borderColor: neutral.border }]}
              >
                <Text style={styles.kvKey} selectable>
                  {key}
                </Text>
                <JsonValue value={value} block={isObject} />
              </View>
            )
          })
        )}
      </Card>
    </>
  )
}

function JsonValue({ value, block }: { value: unknown; block?: boolean }) {
  const tokens = useMemo(() => tokenizeJson(value), [value])
  return (
    <Text style={block ? styles.jsonBlock : styles.kvValue} selectable>
      {tokens.map((token, i) => (
        <Text key={i} style={{ color: TOKEN_COLORS[token.type] }}>
          {token.text}
        </Text>
      ))}
    </Text>
  )
}

const styles = StyleSheet.create({
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  kvRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  kvColumn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  jsonBlock: {
    fontSize: 12,
    fontFamily: 'monospace',
    lineHeight: 17,
  },
  kvKey: {
    flex: 1,
    color: theme.neutral.textMuted,
    fontSize: 12,
    fontFamily: 'monospace',
  },
  kvValue: {
    flex: 1,
    fontSize: 12,
    textAlign: 'right',
    fontFamily: 'monospace',
  },
  emptyText: {
    padding: 14,
  },
})
