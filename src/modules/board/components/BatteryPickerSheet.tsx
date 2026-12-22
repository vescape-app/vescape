import { useMemo, useState, type RefObject } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { BatteryChargingIcon, CheckIcon } from 'phosphor-react-native'
import type { BatteryConfig } from 'vescape-core'

import { Button } from '@/components/base/Button'
import { Text } from '@/components/base/Text'
import { AccentProvider } from '@/components/controls/accent'
import { Input } from '@/components/forms/Input'
import { Stepper } from '@/components/forms/Stepper'
import { EDGE_DRAWER_HORIZONTAL_PADDING, EdgeDrawer } from '@/components/overlays/EdgeDrawer'
import { UnderlineTabs } from '@/components/widgets/UnderlineTabs'
import { theme } from '@/constants/theme'
import { fmtVoltageRange } from '@/helpers/format'
import { useResolvedColor, useResolvedNeutralColors } from '@/hooks/useTheme'
import {
  BATTERY_CELL_PRESETS,
  DEFAULT_BATTERY_CONFIG,
  deriveBatteryConfig,
  getBatteryPreset,
} from '@/modules/battery/lib'
import type { BatteryCellPreset } from '@/modules/battery/lib/types'
import { ResetLink } from '@/modules/board/components/ResetLink'
import { fmtPackSize, manualBatteryConfig, sameBatteryConfig } from '@/modules/board/lib/boardSetup'

const ACCENT = theme.palette.green.color
const FORM_FACTORS = [...new Set(BATTERY_CELL_PRESETS.map((cell) => cell.formFactor))]
const CELLS = [...BATTERY_CELL_PRESETS].sort(
  (a, b) => a.brand.localeCompare(b.brand) || a.model.localeCompare(b.model),
)
const CELL_HEIGHT = 52
const CELL_GAP = 8
const GRID_ROWS = Math.max(
  ...FORM_FACTORS.map((formFactor) =>
    Math.ceil(CELLS.filter((cell) => cell.formFactor === formFactor).length / 2),
  ),
)

interface PackDraft {
  byVoltage: boolean
  formFactor: string
  cellPresetId: string | null
  seriesCount: number
  parallelCount: number
  minVoltage: string
  maxVoltage: string
}

export interface BatteryPickerSheetProps {
  triggerRef: RefObject<View | null>
  current: BatteryConfig | null
  suggested?: BatteryConfig | null
  onSubmit: (config: BatteryConfig) => Promise<void> | void
  onClose: () => void
  testIDPrefix: string
}

export function BatteryPickerSheet({
  triggerRef,
  current,
  suggested = null,
  onSubmit,
  onClose,
  testIDPrefix,
}: BatteryPickerSheetProps) {
  const [visible, setVisible] = useState(true)
  const [draft, setDraft] = useState(() => draftFromConfig(current))
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const change = (patch: Partial<PackDraft>) => {
    setFailed(false)
    setDraft((previous) => ({ ...previous, ...patch }))
  }
  const { byVoltage } = draft
  const config = useMemo(() => configFromDraft(draft), [draft])

  const submit = async () => {
    if (!config || saving) return
    setSaving(true)
    try {
      await onSubmit(config)
      setVisible(false)
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <AccentProvider accent={ACCENT}>
      <EdgeDrawer
        visible={visible}
        triggerRef={triggerRef}
        onClose={onClose}
        title="Battery"
        icon={BatteryChargingIcon}
        iconColor={theme.settingsIcon.battery}
        openFully
        keyboardShouldPersistTaps="handled"
        stickyFooter={
          <View style={styles.footer}>
            {failed ? (
              <Text style={styles.error}>Could not save the battery. Please try again.</Text>
            ) : null}
            <Button
              label={submitLabel(config !== null, byVoltage)}
              variant="success"
              size="lg"
              icon={config ? CheckIcon : undefined}
              disabled={!config}
              loading={saving}
              onPress={submit}
              testID={`${testIDPrefix}-use`}
            />
            <Button
              label={byVoltage ? 'Pick cells instead' : 'I only know the voltage'}
              variant="secondary"
              size="sm"
              disabled={saving}
              onPress={() => change({ byVoltage: !byVoltage })}
              testID={`${testIDPrefix}-${byVoltage ? 'by-cells' : 'by-voltage'}`}
            />
          </View>
        }
      >
        <View style={styles.content} pointerEvents={saving ? 'none' : 'auto'}>
          {byVoltage ? null : (
            <PackSteppers draft={draft} onChange={change} testIDPrefix={testIDPrefix} />
          )}
          <PackSummary
            draft={draft}
            config={config}
            suggested={suggested}
            onReset={() => setDraft(draftFromConfig(suggested))}
            testIDPrefix={testIDPrefix}
          />
          {byVoltage ? null : (
            <UnderlineTabs
              bleed={EDGE_DRAWER_HORIZONTAL_PADDING}
              style={styles.tabs}
              value={draft.formFactor}
              onChange={(formFactor) => change({ formFactor })}
              tabs={FORM_FACTORS.map((formFactor) => ({
                value: formFactor,
                label: `${formFactor} cells`,
                color: ACCENT,
                testID: `${testIDPrefix}-tab-${formFactor}`,
              }))}
            />
          )}
          {byVoltage ? (
            <VoltageFields draft={draft} onChange={change} testIDPrefix={testIDPrefix} />
          ) : (
            <View style={styles.grid} accessibilityRole="radiogroup">
              {CELLS.filter((cell) => cell.formFactor === draft.formFactor).map((cell) => (
                <CellTile
                  key={cell.id}
                  cell={cell}
                  selected={cell.id === draft.cellPresetId}
                  onPress={() => change({ cellPresetId: cell.id })}
                  testID={`${testIDPrefix}-cell-${cell.id}`}
                />
              ))}
            </View>
          )}
        </View>
      </EdgeDrawer>
    </AccentProvider>
  )
}

function submitLabel(valid: boolean, byVoltage: boolean): string {
  if (valid) return 'Use this battery'
  return byVoltage ? 'Check the voltages' : 'Pick your cell'
}

function PackSteppers({
  draft,
  onChange,
  testIDPrefix,
}: {
  draft: PackDraft
  onChange: (patch: Partial<PackDraft>) => void
  testIDPrefix: string
}) {
  return (
    <View style={styles.pair}>
      <View style={styles.field}>
        <Text style={styles.label}>In series</Text>
        <Stepper
          value={draft.seriesCount}
          formatValue={(count) => `${count}S`}
          min={1}
          max={40}
          onChange={(seriesCount) => onChange({ seriesCount })}
          fullWidth
          testIDPrefix={`${testIDPrefix}-series`}
        />
      </View>
      <View style={styles.field}>
        <Text style={styles.label}>In parallel</Text>
        <Stepper
          value={draft.parallelCount}
          formatValue={(count) => `${count}P`}
          min={1}
          max={20}
          onChange={(parallelCount) => onChange({ parallelCount })}
          fullWidth
          testIDPrefix={`${testIDPrefix}-parallel`}
        />
      </View>
    </View>
  )
}

function PackSummary({
  draft,
  config,
  suggested,
  onReset,
  testIDPrefix,
}: {
  draft: PackDraft
  config: BatteryConfig | null
  suggested: BatteryConfig | null
  onReset: () => void
  testIDPrefix: string
}) {
  const accent = useResolvedColor(ACCENT)
  const derived = config ? deriveBatteryConfig(config) : null
  const cell = derived?.preset
  const range = derived ? fmtVoltageRange(derived.minVoltage, derived.maxVoltage) : null
  const title = draft.byVoltage ? range : cell ? `${cell.brand} ${cell.model}` : null
  const details =
    cell && derived?.nominalWh != null
      ? `${range}, ${formatNumber(cell.capacityAh * draft.parallelCount)} Ah, ${Math.round(derived.nominalWh)} Wh`
      : null
  const hint = draft.byVoltage
    ? range
      ? 'Empty to full'
      : 'Full must be above empty'
    : 'Pick your cell below'

  return (
    <View style={styles.summary}>
      {title ? <Text style={[styles.pack, { color: accent }]}>{title}</Text> : null}
      <Text style={styles.details}>{details ?? hint}</Text>
      {suggested ? (
        <View style={styles.resetSlot}>
          {sameBatteryConfig(config, suggested) ? null : (
            <ResetLink
              label={`Back to ${suggestedLabel(suggested)}`}
              onPress={onReset}
              testID={`${testIDPrefix}-reset`}
            />
          )}
        </View>
      ) : null}
    </View>
  )
}

function CellTile({
  cell,
  selected,
  onPress,
  testID,
}: {
  cell: BatteryCellPreset
  selected: boolean
  onPress: () => void
  testID: string
}) {
  const neutral = useResolvedNeutralColors()
  const accent = useResolvedColor(ACCENT)
  const name = `${cell.brand} ${cell.model}`
  const specs = [
    `${formatNumber(cell.capacityAh)} Ah`,
    cell.maxContinuousDischargeA ? `${formatNumber(cell.maxContinuousDischargeA)} A` : null,
    cell.verified ? null : 'unverified',
  ]
    .filter(Boolean)
    .join(', ')
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityLabel={`${name}, ${specs}`}
      accessibilityState={{ selected }}
      testID={testID}
      style={({ pressed }) => [
        styles.cell,
        {
          borderColor: selected ? accent : neutral.border,
          backgroundColor: pressed ? neutral.surface : neutral.surfaceDeep,
        },
      ]}
    >
      <Text
        style={[styles.cellLabel, selected && { color: accent }]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.8}
      >
        {name}
      </Text>
      <Text style={styles.cellSpecs} numberOfLines={1}>
        {specs}
      </Text>
    </Pressable>
  )
}

function VoltageFields({
  draft,
  onChange,
  testIDPrefix,
}: {
  draft: PackDraft
  onChange: (patch: Partial<PackDraft>) => void
  testIDPrefix: string
}) {
  return (
    <View style={styles.voltage}>
      <View style={styles.pair}>
        <View style={styles.field}>
          <Text style={styles.label}>Empty (0%)</Text>
          <Input
            style={styles.voltageInput}
            value={draft.minVoltage}
            onChangeText={(minVoltage) => onChange({ minVoltage })}
            placeholder="V"
            keyboardType="decimal-pad"
            accessibilityLabel="Empty voltage"
            testID={`${testIDPrefix}-manual-min-input`}
          />
        </View>
        <View style={styles.field}>
          <Text style={styles.label}>Full (100%)</Text>
          <Input
            style={styles.voltageInput}
            value={draft.maxVoltage}
            onChangeText={(maxVoltage) => onChange({ maxVoltage })}
            placeholder="V"
            keyboardType="decimal-pad"
            accessibilityLabel="Full voltage"
            testID={`${testIDPrefix}-manual-max-input`}
          />
        </View>
      </View>
      <Text style={styles.details}>
        Look on your charger or battery label for the full voltage.
      </Text>
    </View>
  )
}

function draftFromConfig(config: BatteryConfig | null): PackDraft {
  const preset = config?.mode === 'preset' ? config : null
  const cell = preset ? getBatteryPreset(preset.cellPresetId) : null
  const pack = preset ?? DEFAULT_BATTERY_CONFIG
  const derived = deriveBatteryConfig(config ?? DEFAULT_BATTERY_CONFIG)
  return {
    byVoltage: config?.mode === 'manual',
    formFactor: cell?.formFactor ?? FORM_FACTORS[0]!,
    cellPresetId: cell?.id ?? null,
    seriesCount: pack.seriesCount,
    parallelCount: pack.parallelCount,
    minVoltage: formatNumber(derived.minVoltage),
    maxVoltage: formatNumber(derived.maxVoltage),
  }
}

function configFromDraft(draft: PackDraft): BatteryConfig | null {
  if (draft.byVoltage) return manualBatteryConfig(draft.minVoltage, draft.maxVoltage)
  if (!draft.cellPresetId) return null
  return {
    mode: 'preset',
    cellPresetId: draft.cellPresetId,
    seriesCount: draft.seriesCount,
    parallelCount: draft.parallelCount,
  }
}

function suggestedLabel(config: BatteryConfig): string {
  if (config.mode === 'manual') return fmtVoltageRange(config.minVoltage, config.maxVoltage)
  const size = fmtPackSize(config.seriesCount, config.parallelCount)
  const cell = getBatteryPreset(config.cellPresetId)
  return cell ? `${size} ${cell.model}` : size
}

function formatNumber(value: number): string {
  return String(Number(value.toFixed(2)))
}

const styles = StyleSheet.create({
  content: { gap: 12 },
  summary: { alignItems: 'center', gap: 2 },
  pack: { fontSize: 20, lineHeight: 26, fontWeight: '800' },
  details: {
    color: theme.neutral.textSecondary,
    fontSize: 13,
    fontWeight: '500',
    textAlign: 'center',
  },
  resetSlot: { minHeight: 30, justifyContent: 'flex-end' },
  tabs: { marginTop: 0 },
  pair: { flexDirection: 'row', gap: 12 },
  field: { flex: 1, minWidth: 0, gap: 6 },
  label: {
    color: theme.neutral.textSecondary,
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  voltage: { gap: 14 },
  voltageInput: { width: '100%', textAlign: 'center', fontFamily: theme.mono('600') },
  grid: {
    minHeight: GRID_ROWS * (CELL_HEIGHT + CELL_GAP) - CELL_GAP,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignContent: 'flex-start',
    justifyContent: 'space-between',
    rowGap: CELL_GAP,
  },
  cell: {
    width: '48.8%',
    height: CELL_HEIGHT,
    justifyContent: 'center',
    gap: 1,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderRadius: 12,
  },
  cellLabel: { color: theme.neutral.textPrimary, fontSize: 14, fontWeight: '700' },
  cellSpecs: { color: theme.neutral.textSecondary, fontSize: 12, fontWeight: '500' },
  footer: { alignItems: 'center', gap: 8, paddingTop: 10 },
  error: { color: theme.status.error.text, fontSize: 13, fontWeight: '600' },
})
