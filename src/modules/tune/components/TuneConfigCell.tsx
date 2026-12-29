import { View } from 'react-native'
import { Touchable } from '@/components/base/Touchable'
import { Text } from '@/components/base/Text'
import { ArrowCounterClockwiseIcon, CheckIcon } from 'phosphor-react-native'
import type { TuneProfileFieldValue } from 'vescape-core'

import type { ResolvedBoardConfigField } from '@/modules/board/lib/refloatFieldOverlay'
import { isDisplayableFieldValue } from '@/modules/tune/lib/fieldValues'
import { formatProfileValue } from '@/modules/tune/lib/sliderDefinitions'
import { formatTuneFieldValue, formatTuneValue, tuneDisplayValue } from '@/modules/tune/lib/fields'
import { TuneTileFill } from '@/modules/tune/components/TuneTileFill'
import { theme, type ThemeColor } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'

interface TuneConfigCellProps {
  field: ResolvedBoardConfigField
  savedValue: TuneProfileFieldValue | undefined
  boardValue: TuneProfileFieldValue | undefined
  profileValue: TuneProfileFieldValue | undefined
  dirty: boolean
  boardChanged: boolean
  color: ThemeColor
  onPress: () => void
  onRevert: () => void
  onAcceptBoard: () => void
}

export function TuneConfigCell({
  field,
  savedValue,
  boardValue,
  profileValue,
  dirty,
  boardChanged,
  color,
  onPress,
  onRevert,
  onAcceptBoard,
}: TuneConfigCellProps) {
  const styles = useStyles()
  const canAcceptBoard = boardChanged && isDisplayableFieldValue(boardValue)
  const hasActions = dirty || canAcceptBoard
  const progressFraction =
    typeof field.value === 'number' &&
    Number.isFinite(field.value) &&
    field.min != null &&
    field.max != null &&
    Number.isFinite(field.min) &&
    Number.isFinite(field.max) &&
    field.max > field.min
      ? (field.value - field.min) / (field.max - field.min)
      : null

  return (
    <View style={styles.cellWrapper}>
      <Touchable
        style={[styles.cell, dirty && styles.cellDirty, boardChanged && styles.cellBoardChanged]}
        onPress={onPress}
      >
        <TuneTileFill fraction={progressFraction} color={color} />
        {dirty ? (
          <Touchable style={[styles.cellAction, styles.cellRevert]} onPress={onRevert}>
            <ArrowCounterClockwiseIcon size={13} color={theme.palette.sky.text} weight="bold" />
          </Touchable>
        ) : null}
        {canAcceptBoard ? (
          <Touchable
            style={[styles.cellAction, styles.cellAccept, dirty && styles.cellAcceptStacked]}
            onPress={onAcceptBoard}
          >
            <CheckIcon size={13} color={theme.palette.green.text} weight="bold" />
          </Touchable>
        ) : null}
        <View style={styles.cellHeaderRow}>
          <Text
            variant="detail"
            weight="800"
            style={[styles.cellLabel, hasActions && styles.cellLabelWithAction]}
            numberOfLines={2}
          >
            {field.label}
          </Text>
        </View>
        <Text style={styles.cellValue} numberOfLines={1} adjustsFontSizeToFit selectable>
          {formatTuneFieldValue(field)}
        </Text>
        {dirty && isDisplayableFieldValue(savedValue) ? (
          <Text
            variant="micro"
            tone="sky"
            weight="800"
            style={[styles.cellNote, styles.cellTextWithActions]}
            numberOfLines={1}
          >
            was {formatTuneValue(tuneDisplayValue(field.id, savedValue, field.displayScale))}
          </Text>
        ) : null}
        {boardChanged ? (
          <Text
            variant="micro"
            tone="secondary"
            weight="800"
            style={[styles.cellNote, hasActions && styles.cellTextWithActions]}
            numberOfLines={1}
          >
            profile{' '}
            {formatProfileValue(
              profileValue == null
                ? profileValue
                : tuneDisplayValue(field.id, profileValue, field.displayScale),
            )}
          </Text>
        ) : null}
        {canAcceptBoard ? (
          <Text
            variant="micro"
            tone="green"
            weight="900"
            style={[styles.cellNote, styles.cellTextWithActions]}
            numberOfLines={1}
          >
            board {formatTuneValue(tuneDisplayValue(field.id, boardValue, field.displayScale))}
          </Text>
        ) : null}
      </Touchable>
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
  cellWrapper: {
    flex: 1,
  },
  cell: {
    minHeight: 82,
    paddingTop: 7,
    paddingBottom: 10,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.neutral.border,
    backgroundColor: t.neutral.surfaceDeep,
    overflow: 'hidden',
  },
  cellDirty: {
    borderColor: t.palette.sky.border,
  },
  cellBoardChanged: {
    borderColor: t.palette.green.border,
  },
  cellAction: {
    position: 'absolute',
    top: 7,
    right: 8,
    zIndex: 1,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cellRevert: { backgroundColor: t.palette.sky.bg },
  cellAccept: { backgroundColor: t.palette.green.bg },
  cellAcceptStacked: {
    top: 39,
  },
  cellHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  cellValue: {
    position: 'absolute',
    right: 10,
    bottom: 4,
    color: t.neutral.textPrimary,
    fontSize: 22,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
    maxWidth: '58%',
    textAlign: 'right',
  },
  cellTextWithActions: {
    paddingRight: 26,
  },
  cellNote: { marginTop: 1 },
  cellLabel: { flex: 1, minWidth: 0 },
  cellLabelWithAction: {
    paddingRight: 26,
  },
}))
