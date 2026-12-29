import { useEffect } from 'react'
import { View, StyleSheet } from 'react-native'
import { ArrowCounterClockwiseIcon, EyeSlashIcon } from 'phosphor-react-native'
import type { BoardConfigChangeDiff } from 'vescape-core'
import { Button } from '@/components/base/Button'
import { IconButton } from '@/components/base/IconButton'
import { InlineError } from '@/components/base/InlineError'
import { Text } from '@/components/base/Text'
import { FadeCardModal } from '@/components/modals/FadeCardModal'
import { temperatureFromC, temperatureSymbol, type TemperatureUnit } from '@/helpers/units'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { useAsyncAction } from '@/hooks/useAsyncAction'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { useBoardConfigChangeNoticeStore } from '@/modules/board/store/boardConfigChangeNoticeStore'

function value(
  v: number | boolean | null,
  unit: string | null,
  temperatureUnit: TemperatureUnit,
): string {
  if (v === null) return 'Removed'
  if (typeof v === 'number' && unit === '°C') {
    return `${Math.round(temperatureFromC(v, temperatureUnit))} ${temperatureSymbol(temperatureUnit)}`
  }
  const text = typeof v === 'boolean' ? (v ? 'On' : 'Off') : String(v)
  return unit && typeof v === 'number' ? `${text} ${unit}` : text
}

interface BoardConfigChangeNoticeModalViewProps {
  visible: boolean
  boardName: string
  diffs: BoardConfigChangeDiff[]
  ignoredFields?: string[]
  error?: string | null
  onDismiss: () => void
  onToggleIgnoreField?: (fieldId: string, ignored: boolean) => void
}

export function BoardConfigChangeNoticeModalView({
  visible,
  boardName,
  diffs,
  ignoredFields = EMPTY_FIELDS,
  error,
  onDismiss,
  onToggleIgnoreField,
}: BoardConfigChangeNoticeModalViewProps) {
  const styles = useStyles()
  const { temperatureUnit } = useUserPreferences()
  return (
    <FadeCardModal
      visible={visible}
      title="Board configuration changed"
      showClose={false}
      onRequestClose={onDismiss}
      footer={<Button label="Dismiss" onPress={onDismiss} />}
    >
      <Text variant="body" tone="secondary" style={styles.intro}>
        {boardName} was changed outside Vescape.
      </Text>
      {diffs.map((diff) => {
        const ignored = ignoredFields.includes(diff.fieldId)
        return (
          <View key={diff.fieldId} style={styles.row}>
            <View style={[styles.rowText, ignored && styles.rowTextIgnored]}>
              <Text variant="body" weight="700">
                {diff.label}
              </Text>
              <Text variant="body" tone="secondary">
                {value(diff.oldValue, diff.unit, temperatureUnit)} →{' '}
                {value(diff.newValue, diff.unit, temperatureUnit)}
              </Text>
              {ignored ? (
                <Text variant="hint" tone="muted">
                  Will be ignored next time
                </Text>
              ) : null}
            </View>
            {onToggleIgnoreField ? (
              <IconButton
                icon={ignored ? ArrowCounterClockwiseIcon : EyeSlashIcon}
                size="sm"
                accessibilityLabel={
                  ignored ? `Stop ignoring ${diff.label}` : `Ignore ${diff.label}`
                }
                testID={`ignore-config-change-${diff.fieldId}`}
                onPress={() => onToggleIgnoreField(diff.fieldId, !ignored)}
              />
            ) : null}
          </View>
        )
      })}
      <InlineError message={error} style={styles.error} />
    </FadeCardModal>
  )
}

export function BoardConfigChangeNoticeModal() {
  const { run, error, clearError } = useAsyncAction<string>()
  const notice = useBoardConfigChangeNoticeStore((s) => s.notice)
  const dismiss = useBoardConfigChangeNoticeStore((s) => s.dismiss)
  const board = useBoardStore((s) => s.boards.find((b) => b.id === s.activeBoardId))
  const setConfigChangeFieldIgnored = useBoardStore((s) => s.setConfigChangeFieldIgnored)
  const visible = !!notice && notice.boardId === board?.id

  useEffect(() => {
    clearError()
  }, [notice?.detectedAtMs, visible, clearError])

  return (
    <BoardConfigChangeNoticeModalView
      visible={visible}
      boardName={board?.name ?? 'Board'}
      diffs={notice?.diffs ?? EMPTY_DIFFS}
      ignoredFields={board?.ignoredConfigChangeFields ?? EMPTY_FIELDS}
      error={error}
      onDismiss={() => void dismiss()}
      onToggleIgnoreField={
        board
          ? (fieldId, ignored) =>
              void run(
                () => setConfigChangeFieldIgnored(board.id, fieldId, ignored),
                'Could not update ignored field.',
                fieldId,
              )
          : undefined
      }
    />
  )
}

const EMPTY_DIFFS: BoardConfigChangeDiff[] = []
const EMPTY_FIELDS: string[] = []
const useStyles = createThemedStyles((t) => ({
  intro: { marginBottom: 12 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.neutral.border,
  },
  rowText: { flex: 1, gap: 3 },
  rowTextIgnored: { opacity: 0.55 },
  error: { marginTop: 8 },
}))
