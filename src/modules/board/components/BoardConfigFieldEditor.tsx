import { useEffect, useMemo, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import {
  ArrowCounterClockwiseIcon,
  LockSimpleIcon,
  MinusIcon,
  PlusIcon,
  QuestionIcon,
  WarningIcon,
} from 'phosphor-react-native'

import { IconButton } from '@/components/base/IconButton'
import { Text } from '@/components/base/Text'
import { Switch } from '@/components/controls/Switch'
import { Input } from '@/components/forms/Input'
import { Select, type SelectOption } from '@/components/forms/Select'
import { theme } from '@/constants/theme'
import { useResolvedControlColors, useResolvedNeutralColors } from '@/hooks/useTheme'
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

export function BoardConfigFieldEditor({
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
  const neutral = useResolvedNeutralColors()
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
        <View style={styles.readonlyWrap}>
          <LockSimpleIcon size={13} color={theme.neutral.textMuted} weight="duotone" />
          <Text style={styles.readonlyValue}>
            {formatBoardConfigFieldValue(field, value, temperatureUnit)}
          </Text>
        </View>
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
      <View
        style={[
          styles.stepper,
          { backgroundColor: control.background, borderColor: control.border },
          disabled && styles.disabledControl,
        ]}
      >
        <Pressable
          style={[styles.stepperButton, (!canDecrement || disabled) && styles.buttonDisabled]}
          disabled={!canDecrement || disabled}
          onPress={() => stepBy(-1)}
          accessibilityRole="button"
          accessibilityLabel={`Decrease ${field.label}`}
          testID={`board-config-dec-${field.id}`}
        >
          <MinusIcon size={14} color={control.icon} weight="bold" />
        </Pressable>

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
          <Pressable
            style={styles.valueWrap}
            disabled={disabled}
            onPress={() => {
              setDraftText(formattedDisplayValue)
              setEditingText(true)
            }}
            accessibilityRole="button"
            accessibilityLabel={`Edit ${field.label}`}
            testID={`board-config-value-${field.id}`}
          >
            <Text style={[styles.stepperValue, { color: control.text }]}>
              {formattedDisplayValue}
            </Text>
            {displayUnit ? (
              <Text style={[styles.stepperUnit, { color: control.textMuted }]}>{displayUnit}</Text>
            ) : null}
          </Pressable>
        )}

        <Pressable
          style={[styles.stepperButton, (!canIncrement || disabled) && styles.buttonDisabled]}
          disabled={!canIncrement || disabled}
          onPress={() => stepBy(1)}
          accessibilityRole="button"
          accessibilityLabel={`Increase ${field.label}`}
          testID={`board-config-inc-${field.id}`}
        >
          <PlusIcon size={14} color={control.icon} weight="bold" />
        </Pressable>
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
            style={styles.description}
            numberOfLines={canShowInfo ? 2 : undefined}
            textBreakStrategy="highQuality"
            lineBreakStrategyIOS="standard"
          >
            {inlineDescription}
          </Text>
        ) : null}
        {rebootNote && isModified ? <Text style={styles.rebootNote}>{rebootNote}</Text> : null}
      </>
    )
  }

  return (
    <View
      style={[
        styles.row,
        isModified && {
          backgroundColor: neutral.surface,
        },
      ]}
      testID={`board-config-field-${field.id}`}
    >
      <View style={styles.mainRow}>
        {canShowInfo ? (
          <Pressable
            style={styles.labelBlock}
            hitSlop={6}
            onPress={() => onInfoPress?.(field)}
            accessibilityRole="button"
            accessibilityLabel={`About ${field.label}`}
            testID={`board-config-info-${field.id}`}
          >
            {renderLabelContent()}
          </Pressable>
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
}

const styles = StyleSheet.create({
  row: {
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 6,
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
    backgroundColor: theme.palette.sky.color,
    marginTop: 7,
    flexShrink: 0,
  },
  label: {
    color: theme.neutral.textPrimary,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    flexShrink: 1,
  },
  description: {
    color: theme.neutral.textMuted,
    fontSize: 12,
    lineHeight: 17,
  },
  rebootNote: {
    color: theme.palette.sky.text,
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 15,
  },
  controlCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  readonlyWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  readonlyValue: {
    color: theme.neutral.textSecondary,
    fontSize: 14,
    fontWeight: '600',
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
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
  },
  stepperUnit: {
    fontSize: 10,
    fontWeight: '600',
    lineHeight: 12,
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
})
