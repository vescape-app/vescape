import { useMemo, useRef, useState, type RefObject } from 'react'
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native'
import { BatteryChargingIcon, CheckIcon } from 'phosphor-react-native'
import type { BatteryConfig } from 'vescape-core'

import { Button } from '@/components/base/Button'
import { Text } from '@/components/base/Text'
import { AccentProvider } from '@/components/controls/accent'
import { RadioIndicator } from '@/components/controls/RadioIndicator'
import { Input } from '@/components/forms/Input'
import { Stepper } from '@/components/forms/Stepper'
import { EDGE_DRAWER_HORIZONTAL_PADDING, EdgeDrawer } from '@/components/overlays/EdgeDrawer'
import { SettingsCard } from '@/components/settings/SettingsCard'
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
const VOLTAGE_TAB = 'voltage'
const FORM_FACTORS = [...new Set(BATTERY_CELL_PRESETS.map((cell) => cell.formFactor))]
const CELLS = [...BATTERY_CELL_PRESETS].sort(
  (a, b) => a.brand.localeCompare(b.brand) || a.model.localeCompare(b.model),
)
const MIN_LIST_SCREEN_FRACTION = 0.4

interface PackDraft {
  tab: string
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
  const { height } = useWindowDimensions()
  const [visible, setVisible] = useState(true)
  const [draft, setDraft] = useState(() => draftFromConfig(current))
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const selectedCellRef = useRef<View>(null)
  const change = (patch: Partial<PackDraft>) => {
    setFailed(false)
    setDraft((previous) => ({ ...previous, ...patch }))
  }
  const byVoltage = draft.tab === VOLTAGE_TAB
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
        contentPageKey={draft.tab}
        initialFocusRef={current?.mode === 'preset' ? selectedCellRef : undefined}
        keyboardShouldPersistTaps="handled"
        stickyHeader={
          <View style={styles.header}>
            <PackSummary
              draft={draft}
              config={config}
              suggested={suggested}
              onReset={() => setDraft(draftFromConfig(suggested))}
              testIDPrefix={testIDPrefix}
            />
            <UnderlineTabs
              bleed={EDGE_DRAWER_HORIZONTAL_PADDING}
              style={styles.tabs}
              value={draft.tab}
              onChange={(tab) => change({ tab })}
              tabs={[
                ...FORM_FACTORS.map((formFactor) => ({
                  value: formFactor,
                  label: `${formFactor} cells`,
                  color: ACCENT,
                  testID: `${testIDPrefix}-tab-${formFactor}`,
                })),
                {
                  value: VOLTAGE_TAB,
                  label: 'Voltage only',
                  color: ACCENT,
                  testID: `${testIDPrefix}-tab-voltage`,
                },
              ]}
            />
            {byVoltage ? null : (
              <View style={styles.pair}>
                <View style={styles.field}>
                  <Text style={styles.label}>In series</Text>
                  <Stepper
                    value={draft.seriesCount}
                    min={1}
                    max={40}
                    onChange={(seriesCount) => change({ seriesCount })}
                    fullWidth
                    testIDPrefix={`${testIDPrefix}-series`}
                  />
                </View>
                <View style={styles.field}>
                  <Text style={styles.label}>In parallel</Text>
                  <Stepper
                    value={draft.parallelCount}
                    min={1}
                    max={20}
                    onChange={(parallelCount) => change({ parallelCount })}
                    fullWidth
                    testIDPrefix={`${testIDPrefix}-parallel`}
                  />
                </View>
              </View>
            )}
          </View>
        }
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
          </View>
        }
      >
        <View
          style={{ minHeight: height * MIN_LIST_SCREEN_FRACTION }}
          pointerEvents={saving ? 'none' : 'auto'}
        >
          {byVoltage ? (
            <VoltageFields draft={draft} onChange={change} testIDPrefix={testIDPrefix} />
          ) : (
            <SettingsCard>
              {CELLS.filter((cell) => cell.formFactor === draft.tab).map((cell) => (
                <CellRow
                  key={cell.id}
                  cell={cell}
                  selected={cell.id === draft.cellPresetId}
                  rowRef={
                    current?.mode === 'preset' && cell.id === current.cellPresetId
                      ? selectedCellRef
                      : undefined
                  }
                  onPress={() => change({ cellPresetId: cell.id })}
                  testID={`${testIDPrefix}-cell-${cell.id}`}
                />
              ))}
            </SettingsCard>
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
  const byVoltage = draft.tab === VOLTAGE_TAB
  const details = [
    range,
    cell ? `${formatNumber(cell.capacityAh * draft.parallelCount)} Ah` : null,
    derived?.nominalWh != null ? `${Math.round(derived.nominalWh)} Wh` : null,
  ].filter(Boolean)

  return (
    <View style={styles.summary}>
      <Text style={[styles.pack, { color: accent }]}>
        {byVoltage
          ? (range ?? 'Voltage only')
          : fmtPackSize(draft.seriesCount, draft.parallelCount)}
      </Text>
      {cell ? (
        <Text style={styles.cellName}>
          {cell.brand} {cell.model}
        </Text>
      ) : null}
      <Text style={styles.details}>
        {byVoltage
          ? range
            ? 'Empty to full'
            : 'Full must be above empty'
          : cell
            ? details.join(', ')
            : 'Pick your cell below'}
      </Text>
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

function CellRow({
  cell,
  selected,
  rowRef,
  onPress,
  testID,
}: {
  cell: BatteryCellPreset
  selected: boolean
  rowRef?: RefObject<View | null>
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
  ].filter(Boolean)
  return (
    <View ref={rowRef} collapsable={false}>
      <Pressable
        onPress={onPress}
        accessibilityRole="radio"
        accessibilityLabel={`${name}, ${specs.join(', ')}`}
        accessibilityState={{ selected }}
        testID={testID}
        style={({ pressed }) => [styles.cell, pressed && { backgroundColor: neutral.surface }]}
      >
        <View style={styles.cellText}>
          <Text style={[styles.cellLabel, selected && { color: accent }]}>{name}</Text>
          <Text style={styles.cellSpecs}>{specs.join(', ')}</Text>
        </View>
        <RadioIndicator selected={selected} />
      </Pressable>
    </View>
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
    tab: config?.mode === 'manual' ? VOLTAGE_TAB : (cell?.formFactor ?? FORM_FACTORS[0]!),
    cellPresetId: cell?.id ?? null,
    seriesCount: pack.seriesCount,
    parallelCount: pack.parallelCount,
    minVoltage: formatNumber(derived.minVoltage),
    maxVoltage: formatNumber(derived.maxVoltage),
  }
}

function configFromDraft(draft: PackDraft): BatteryConfig | null {
  if (draft.tab === VOLTAGE_TAB) return manualBatteryConfig(draft.minVoltage, draft.maxVoltage)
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
  header: { gap: 12, paddingBottom: 12 },
  summary: { alignItems: 'center', gap: 2 },
  pack: { fontSize: 32, lineHeight: 40, fontWeight: '800' },
  cellName: { color: theme.neutral.textPrimary, fontSize: 15, fontWeight: '700' },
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
  cell: {
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  cellText: { flex: 1, gap: 2 },
  cellLabel: { color: theme.neutral.textPrimary, fontSize: 15, fontWeight: '600' },
  cellSpecs: { color: theme.neutral.textSecondary, fontSize: 12, fontWeight: '500' },
  footer: { alignItems: 'center', gap: 8, paddingTop: 10 },
  error: { color: theme.status.error.text, fontSize: 13, fontWeight: '600' },
})
