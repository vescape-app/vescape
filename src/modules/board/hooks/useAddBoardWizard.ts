import { useMemo, useRef, useState } from 'react'
import { router } from 'expo-router'
import { useShallow } from 'zustand/react/shallow'
import type { BatteryConfig, BoardLink } from 'vescape-core'

import {
  ALERT_PRESET_FALLBACK_LEVEL,
  ALERT_PRESET_METRICS,
  type AlertPresetMetric,
} from '@/modules/alerts/lib/alertPresets'
import type { DraftAlertSetup } from '@/modules/alerts/hooks/useMetricAlerts'
import { formatAlertPresetSpec } from '@/modules/alerts/lib/alertSoundString'
import { DEFAULT_BOARD_TOP_SPEED_KMH } from '@/modules/alerts/lib/boardAlertSettings'
import { useAlertsStore } from '@/modules/alerts/store/alertsStore'
import { deriveBatteryConfig } from '@/modules/battery/lib'
import type { DerivedBatteryConfig } from '@/modules/battery/lib/types'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { reportUnexpectedError } from '@/config/sentry'
import { errorMessage } from '@/helpers/error'
import { generateId } from '@/helpers/id'
import { DEFAULT_RAIL_COLOR_ID, type RailColorId } from '@/modules/board/lib/railColor'
import type { RailId } from '@/modules/board/lib/railPresets'
import { getBoardPreset } from '@/modules/board/lib/boardPresets'

const DEFAULT_RAIL_ID: RailId = 'xr'

export type DraftAlertSetupBag = Record<AlertPresetMetric, DraftAlertSetup>

const DEFAULT_DRAFT_ALERT_SETUP = Object.fromEntries(
  ALERT_PRESET_METRICS.map((metric): [AlertPresetMetric, DraftAlertSetup] => [
    metric,
    { level: ALERT_PRESET_FALLBACK_LEVEL, rules: [] },
  ]),
) as DraftAlertSetupBag

export const WIZARD_STEPS = ['scan', 'model', 'setup', 'presets', 'confirm'] as const
export type WizardStepId = (typeof WIZARD_STEPS)[number]

type PairPhase = 'select' | 'probing'

interface AddBoardWizardState {
  boardId: string
  step: number
  stepId: WizardStepId
  steps: readonly WizardStepId[]
  pairPhase: PairPhase
  bleId: string
  bleName: string
  draftLink: BoardLink | null
  name: string
  description: string
  railId: RailId
  railColorId: RailColorId
  boardPresetId: string | null
  battery: BatteryConfig | null
  topSpeedKmh: number
  alertSetup: DraftAlertSetupBag
  hasBatteryConfig: boolean
  batteryConfig: DerivedBatteryConfig | null
  canSave: boolean
  saving: boolean
  saveError: string | null
}

interface AddBoardWizardActions {
  setStep: (step: number) => void
  next: () => void
  back: () => void
  selectDevice: (id: string, deviceName: string) => void
  clearDevice: () => void
  onDeviceProbed: (link: BoardLink) => void
  continueOffline: () => void
  setName: (v: string) => void
  setDescription: (v: string) => void
  setRailId: (v: RailId) => void
  setRailColorId: (v: RailColorId) => void
  selectBoardPreset: (id: string) => void
  selectCustomBuild: () => void
  setBattery: (v: BatteryConfig) => void
  setTopSpeedKmh: (v: number) => void
  setAlertSetup: (metric: AlertPresetMetric, setup: DraftAlertSetup) => void
  save: () => Promise<void>
}

export type UseAddBoardWizard = AddBoardWizardState & AddBoardWizardActions

export function useAddBoardWizard(): UseAddBoardWizard {
  const { addBoard, setActiveBoard } = useBoardStore(
    useShallow((s) => ({ addBoard: s.addBoard, setActiveBoard: s.setActiveBoard })),
  )

  const steps = WIZARD_STEPS

  const [step, setStep] = useState(0)
  const [boardId] = useState(generateId)
  const [pairPhase, setPairPhase] = useState<PairPhase>('select')
  const [bleId, setBleId] = useState('')
  const [bleName, setBleName] = useState('')
  const [draftLink, setDraftLink] = useState<BoardLink | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [railId, setRailId] = useState<RailId>(DEFAULT_RAIL_ID)
  const [railColorId, setRailColorId] = useState<RailColorId>(DEFAULT_RAIL_COLOR_ID)
  const [boardPresetId, setBoardPresetId] = useState<string | null>(null)
  const [battery, setBattery] = useState<BatteryConfig | null>(null)
  const [topSpeedKmh, setTopSpeedKmh] = useState(DEFAULT_BOARD_TOP_SPEED_KMH)
  const [alertSetup, setAlertSetup] = useState<DraftAlertSetupBag>(DEFAULT_DRAFT_ALERT_SETUP)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const setMetricAlertSetup = (metric: AlertPresetMetric, setup: DraftAlertSetup) =>
    setAlertSetup((prev) => ({ ...prev, [metric]: setup }))

  const derivedBattery = useMemo(() => deriveBatteryConfig(battery), [battery])
  const hasBatteryConfig = derivedBattery.warning == null
  const canSave = Boolean(name.trim()) && hasBatteryConfig

  const next = () => setStep((s) => Math.min(s + 1, steps.length - 1))
  const back = () => {
    setSaveError(null)
    setStep((s) => Math.max(s - 1, 0))
  }

  const selectBoardPreset = (id: string) => {
    const preset = getBoardPreset(id)
    if (!preset) return
    if (id !== boardPresetId) {
      setBoardPresetId(id)
      setRailId(preset.railId)
      setBattery(preset.batteryConfig)
    }
    next()
  }

  const selectCustomBuild = () => {
    if (boardPresetId !== null) {
      setBoardPresetId(null)
      setRailId(DEFAULT_RAIL_ID)
      setBattery(null)
    }
    next()
  }

  const selectDevice = (id: string, deviceName: string) => {
    setBleId(id)
    setBleName(deviceName)
    if (!name.trim()) setName(deviceName)
    setDraftLink(null)
    setPairPhase('probing')
  }

  const clearDevice = () => {
    setBleId('')
    setBleName('')
    setDraftLink(null)
    setPairPhase('select')
  }

  const onDeviceProbed = (link: BoardLink) => {
    setDraftLink(link)
    setPairPhase('select')
    next()
  }

  const continueOffline = () => {
    clearDevice()
    next()
  }

  const save = async () => {
    if (!canSave || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    setSaveError(null)
    try {
      await persistBoard()
    } catch (error) {
      reportUnexpectedError(error, 'add_board_save')
      setSaveError(errorMessage(error, 'The board could not be saved. Please try again.'))
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const persistBoard = async () => {
    const presets = Object.fromEntries(
      ALERT_PRESET_METRICS.map((metric) => {
        const { level } = alertSetup[metric]
        return [metric, formatAlertPresetSpec({ level, options: [] })]
      }),
    )
    const rules = Object.values(alertSetup).flatMap((setup) =>
      setup.rules.map((rule) => ({ ...rule, boardId })),
    )
    const board = await addBoard({
      id: boardId,
      name: name.trim(),
      description: description.trim() || undefined,
      personalization: { railId, railColorId },
      link: draftLink,
      batteryConfig: battery,
      topSpeedKmh,
      alertPresetsOnboarded: true,
      alerts: { presets, rules },
    })
    setActiveBoard(board.id)
    await useAlertsStore.getState().load(board.id)
    router.dismissAll()
  }

  return {
    boardId,
    step,
    stepId: steps[step] ?? steps[steps.length - 1]!,
    steps,
    pairPhase,
    bleId,
    bleName,
    draftLink,
    name,
    description,
    railId,
    railColorId,
    boardPresetId,
    battery,
    topSpeedKmh,
    alertSetup,
    hasBatteryConfig,
    batteryConfig: hasBatteryConfig ? derivedBattery : null,
    canSave,
    saving,
    saveError,
    setStep,
    next,
    back,
    selectDevice,
    clearDevice,
    onDeviceProbed,
    continueOffline,
    setName,
    setDescription,
    setRailId,
    setRailColorId,
    selectBoardPreset,
    selectCustomBuild,
    setBattery,
    setTopSpeedKmh,
    setAlertSetup: setMetricAlertSetup,
    save,
  }
}
