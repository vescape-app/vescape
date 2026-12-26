import { memo, useEffect, useMemo, useState } from 'react'
import { View } from 'react-native'
import {
  ArrowCounterClockwiseIcon,
  MinusIcon,
  PlusIcon,
  QuestionIcon,
  WarningIcon,
} from 'phosphor-react-native'

import { IconButton } from '@/components/base/IconButton'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { Switch } from '@/components/controls/Switch'
import { Input } from '@/components/forms/Input'
import { Select, type SelectOption } from '@/components/forms/Select'
import { theme } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { useResolvedControlColors } from '@/hooks/useTheme'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import {
  boardConfigDisplayUnit,
  buildBoardConfigFieldInfo,
  decimalsForField,
  formatBoardConfigFieldValue,
  formatNumericDisplay,
  getBoardConfigRebootNote,
  parseBoardConfigDraftInput,
  resolveBoardConfigEditorKind,
  stepBoardConfigNumericValue,
  toBoardConfigDisplayValue,
} from '@/modules/board/lib/boardConfigChangeset'
import type { ResolvedBoardConfigField } from '@/modules/board/lib/refloatFieldOverlay'

export interface BoardConfigFieldEditorProps {
  field: ResolvedBoardConfigField
  value: number | boolean | string
  isModified?: boolean
  disabled?: boolean
  refloatBaseVersion?: string | null
  showDescription?: boolean
  onChange?: (fieldId: string, nextValue: number | boolean) => void
  onReset?: (fieldId: string) => void
  onInfoPress?: (field: ResolvedBoardConfigField) => void
}

function preventTrailingOrphan(text: string): string {
  const trimmed = text.trim()
  const lastSpace = trimmed.lastIndexOf(' ')
  if (lastSpace <= 0) return trimmed
  const prevSpace = trimmed.lastIndexOf(' ', lastSpace - 1)
  if (prevSpace <= 0) return trimmed
  if (trimmed.length - (prevSpace + 1) > 20) return trimmed
  return `${trimmed.slice(0, lastSpace)}\u00A0${trimmed.slice(lastSpace + 1)}`
}

export const BoardConfigFieldEditor = memo(function BoardConfigFieldEditor({
  field,
  value,
  isModified = false,
  disabled = false,
  refloatBaseVersion,
  showDescription = false,
  onChange,
  onReset,
  onInfoPress,
}: BoardConfigFieldEditorProps) {
  const styles = useStyles()
  const control = useResolvedControlColors()
  const { temperatureUnit } = useUserPreferences()
  const editorKind = resolveBoardConfigEditorKind(field)
  const isReadOnlyField = editorKind === 'readonly'
  const isNonInteractive = isReadOnlyField || disabled
  const rebootNote = getBoardConfigRebootNote(field.id, refloatBaseVersion)
  const canShowInfo = Boolean(onInfoPress && buildBoardConfigFieldInfo(field, refloatBaseVersion))
  const decimals = decimalsForField(field)
  const numericValue = typeof value === 'number' && Number.isFinite(value) ? value : 0
  const displayValue = toBoardConfigDisplayValue(field, numericValue, temperatureUnit)
  const formattedDisplayValue = formatNumericDisplay(displayValue, decimals)

  const [editingText, setEditingText] = useState(false)
  const [draftText, setDraftText] = useState('')

  useEffect(() => {
    if (disabled && editingText) {
      setEditingText(false)
      return
    }
    if (!editingText) return
    setDraftText(formattedDisplayValue)
  }, [disabled, editingText, formattedDisplayValue])

  const enumOptions = useMemo<SelectOption<string>[]>(
    () => field.enumNames.map((name, index) => ({ label: name, value: String(index) })),
    [field.enumNames],
  )

  const commitDraftText = () => {
    setEditingText(false)
    if (!onChange || isNonInteractive) return
    if (draftText.replace(',', '.').trim() === formattedDisplayValue) return
    const nextRaw = parseBoardConfigDraftInput(field, draftText, temperatureUnit)
    if (nextRaw === null) return
    onChange(field.id, nextRaw)
  }

  const stepBy = (direction: 1 | -1) => {
    if (!onChange || isNonInteractive) return
    const nextRaw = stepBoardConfigNumericValue(field, numericValue, direction, temperatureUnit)
    onChange(field.id, nextRaw)
  }

  const canDecrement = field.hardMin == null || numericValue > field.hardMin
  const canIncrement = field.hardMax == null || numericValue < field.hardMax

  const renderControl = () => {
    if (isReadOnlyField) {
      return (
        <Text variant="body" tone="secondary" weight="600">
          {formatBoardConfigFieldValue(field, value, temperatureUnit)}
        </Text>
      )
    }

    if (editorKind === 'switch') {
      const boolValue = typeof value === 'boolean' ? value : value !== 0
      return (
        <Switch
          value={boolValue}
          disabled={disabled}
          accessibilityLabel={field.label}
          testID={`board-config-switch-${field.id}`}
          onValueChange={(next) => onChange?.(field.id, next)}
        />
      )
    }

    if (editorKind === 'enum') {
      const selected = String(Math.round(numericValue))
      return (
        <Select
          options={enumOptions}
          value={selected}
          disabled={disabled}
          style={styles.enumSelect}
          testID={`board-config-enum-${field.id}`}
          onChange={(next) => {
            if (disabled) return
            const parsed = Number(next)
            if (Number.isFinite(parsed)) onChange?.(field.id, parsed)
          }}
        />
      )
    }

    const displayUnit = boardConfigDisplayUnit(field, editorKind, temperatureUnit)

    return (
      <View style={[styles.stepper, disabled && styles.disabledControl]}>
        <Touchable
          style={[styles.stepperButton, (!canDecrement || disabled) && styles.buttonDisabled]}
          disabled={!canDecrement || disabled}
          onPress={() => stepBy(-1)}
          accessibilityLabel={`Decrease ${field.label}`}
          testID={`board-config-dec-${field.id}`}
        >
          <MinusIcon size={14} color={control.icon} weight="bold" />
        </Touchable>

        {editingText && !disabled ? (
          <View style={styles.inlineInputWrap}>
            <Input
              value={draftText}
              onChangeText={setDraftText}
              onBlur={commitDraftText}
              onSubmitEditing={commitDraftText}
              keyboardType="decimal-pad"
              autoFocus
              selectTextOnFocus
              style={styles.inlineInput}
              testID={`board-config-input-${field.id}`}
            />
          </View>
        ) : (
          <Touchable
            style={styles.valueWrap}
            disabled={disabled}
            onPress={() => {
              setDraftText(formattedDisplayValue)
              setEditingText(true)
            }}
            accessibilityLabel={`Edit ${field.label}`}
            testID={`board-config-value-${field.id}`}
          >
            <Text variant="body" weight="700" style={styles.stepperValue}>
              {formattedDisplayValue}
            </Text>
            {displayUnit ? (
              <Text variant="micro" style={styles.stepperUnit}>
                {displayUnit}
              </Text>
            ) : null}
          </Touchable>
        )}

        <Touchable
          style={[styles.stepperButton, (!canIncrement || disabled) && styles.buttonDisabled]}
          disabled={!canIncrement || disabled}
          onPress={() => stepBy(1)}
          accessibilityLabel={`Increase ${field.label}`}
          testID={`board-config-inc-${field.id}`}
        >
          <PlusIcon size={14} color={control.icon} weight="bold" />
        </Touchable>
      </View>
    )
  }

  const renderLabelContent = () => {
    const rawDescription = field.shortDescription ?? field.description
    const inlineDescription = rawDescription ? preventTrailingOrphan(rawDescription) : null
    const showLabelIcon = field.risk === 'risky' || canShowInfo
    return (
      <>
        <View style={styles.labelLine}>
          {isModified ? <View style={styles.modifiedDot} /> : null}
          <Text
            variant="body"
            weight="600"
            style={styles.label}
            textBreakStrategy="highQuality"
            lineBreakStrategyIOS="standard"
          >
            {field.label}
            {showLabelIcon ? (
              <>
                {'\u00A0'}
                <View style={styles.inlineIcon}>
                  {field.risk === 'risky' ? (
                    <WarningIcon size={14} color={theme.status.warning.color} weight="duotone" />
                  ) : (
                    <QuestionIcon size={14} color={theme.neutral.textMuted} weight="bold" />
                  )}
                </View>
              </>
            ) : null}
          </Text>
        </View>
        {showDescription && inlineDescription ? (
          <Text
            variant="note"
            tone="muted"
            numberOfLines={canShowInfo ? 2 : undefined}
            textBreakStrategy="highQuality"
            lineBreakStrategyIOS="standard"
          >
            {inlineDescription}
          </Text>
        ) : null}
        {rebootNote && isModified ? (
          <Text variant="caption" weight="600" tone="sky">
            {rebootNote}
          </Text>
        ) : null}
      </>
    )
  }

  return (
    <View
      style={[styles.row, isModified && styles.modifiedRow]}
      testID={`board-config-field-${field.id}`}
    >
      <View style={styles.mainRow}>
        {canShowInfo ? (
          <Touchable
            style={styles.labelBlock}
            hitSlop={6}
            onPress={() => onInfoPress?.(field)}
            accessibilityLabel={`About ${field.label}`}
            testID={`board-config-info-${field.id}`}
          >
            {renderLabelContent()}
          </Touchable>
        ) : (
          <View style={styles.labelBlock}>{renderLabelContent()}</View>
        )}

        <View style={styles.controlCluster}>
          {isModified && onReset && !disabled ? (
            <IconButton
              icon={ArrowCounterClockwiseIcon}
              size="sm"
              accessibilityLabel={`Undo change to ${field.label}`}
              testID={`board-config-reset-${field.id}`}
              onPress={() => onReset(field.id)}
            />
          ) : null}
          {renderControl()}
        </View>
      </View>
    </View>
  )
})

const useStyles = createThemedStyles((t) => ({
  row: {
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 6,
  },
  modifiedRow: {
    backgroundColor: t.neutral.surface,
  },
  mainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  labelBlock: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  labelLine: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  inlineIcon: {
    width: 16,
    height: 14,
    alignItems: 'flex-end',
    justifyContent: 'center',
    transform: [{ translateY: 2 }],
  },
  modifiedDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: t.palette.sky.color,
    marginTop: 7,
    flexShrink: 0,
  },
  label: {
    lineHeight: 20,
    flexShrink: 1,
  },
  controlCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  enumSelect: {
    minWidth: 126,
    maxWidth: 168,
    height: 36,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.control.border,
    backgroundColor: t.control.background,
    minHeight: 38,
    overflow: 'hidden',
  },
  disabledControl: {
    opacity: 0.45,
  },
  stepperButton: {
    paddingHorizontal: 10,
    alignSelf: 'stretch',
    justifyContent: 'center',
    alignItems: 'center',
  },
  buttonDisabled: {
    opacity: 0.35,
  },
  valueWrap: {
    minWidth: 52,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    paddingVertical: 5,
  },
  stepperValue: {
    color: t.control.text,
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
  },
  stepperUnit: {
    color: t.control.textMuted,
    textAlign: 'center',
  },
  inlineInputWrap: {
    width: 68,
  },
  inlineInput: {
    height: 34,
    paddingVertical: 0,
    paddingHorizontal: 6,
    textAlign: 'center',
    fontSize: 14,
    borderWidth: 0,
    borderRadius: 0,
  },
}))
