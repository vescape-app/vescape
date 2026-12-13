import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  applyAlertPreset,
  deleteAlertRule,
  getAlertPresets,
  getAlertRules,
  setAlertRuleEnabled,
  upsertAlertRule,
  type AlertPresetIntent,
  type AlertRule,
} from 'vescape-core'

import { errorMessage } from '@/helpers/error'
import { generateId } from '@/helpers/id'
import { useAlertPresetFormat } from '@/modules/alerts/hooks/useAlertPresetFormat'
import { useBoardConfigBases } from '@/modules/alerts/hooks/useBoardConfigBases'
import {
  validBatteryConfig,
  type MetricAlertsController,
} from '@/modules/alerts/hooks/useMetricAlerts'
import {
  ALERT_PRESET_METRICS,
  alertPresetState,
  isPresetAlertRule,
  type AlertPresetMetric,
} from '@/modules/alerts/lib/alertPresets'
import {
  formatGeigerAlertSound,
  parseGeigerAlertSound,
} from '@/modules/alerts/lib/alertSoundString'
import { toTestRule } from '@/modules/alerts/lib/alertTest'
import { boardHasBatteryConfig, boardTopSpeedKmh } from '@/modules/alerts/lib/boardAlertSettings'
import { customRulesForControl } from '@/modules/alerts/lib/customAlertRules'
import { resolvedAlertRules } from '@/modules/alerts/lib/resolvedAlertRules'
import { useAlertsStore } from '@/modules/alerts/store/alertsStore'
import { useBoardStore, type Board } from '@/modules/board/store/boardStore'

export interface BoardAlertRowSummary {
  metric: AlertPresetMetric
  summary: string
}

export function useBoardAlertsEditor(
  board: Board | undefined,
  activeMetric: AlertPresetMetric | null,
) {
  const boardId = board?.id ?? null
  const activeBoardId = useBoardStore((s) => s.activeBoardId)
  const isActiveBoard = boardId != null && boardId === activeBoardId
  const activeRules = useAlertsStore((s) => s.rules)
  const activePresets = useAlertsStore((s) => s.presets)
  const activeStoreBoardId = useAlertsStore((s) => s.boardId)
  const activeConfigBases = useBoardConfigBases()
  const configBases = useMemo(
    () => (isActiveBoard ? activeConfigBases : {}),
    [isActiveBoard, activeConfigBases],
  )
  const { formatSummary } = useAlertPresetFormat()

  const [loadedBoardId, setLoadedBoardId] = useState<string | null>(null)
  const [loadedRules, setLoadedRules] = useState<AlertRule[]>([])
  const [loadedPresets, setLoadedPresets] = useState<Partial<Record<AlertPresetMetric, string>>>({})
  const [error, setError] = useState<string | null>(null)
  const [presetError, setPresetError] = useState<string | null>(null)

  const syncBoard = useCallback(async (id: string) => {
    const [nextRules, nextPresets] = await Promise.all([getAlertRules(id), getAlertPresets(id)])
    setLoadedBoardId(id)
    setLoadedRules(nextRules)
    setLoadedPresets(nextPresets)
    if (useAlertsStore.getState().boardId === id) {
      await useAlertsStore.getState().load(id)
    }
  }, [])

  useEffect(() => {
    if (!boardId) return
    let cancelled = false
    void Promise.all([getAlertRules(boardId), getAlertPresets(boardId)])
      .then(([nextRules, nextPresets]) => {
        if (cancelled) return
        setLoadedBoardId(boardId)
        setLoadedRules(nextRules)
        setLoadedPresets(nextPresets)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err, 'Unable to load Alert Rules.'))
      })
    return () => {
      cancelled = true
    }
  }, [boardId, board?.topSpeedKmh, board?.batteryConfig])

  const useStoreState = isActiveBoard && activeStoreBoardId === boardId
  const rules = useMemo(
    () => (useStoreState ? activeRules : loadedBoardId === boardId ? loadedRules : []),
    [useStoreState, activeRules, loadedBoardId, boardId, loadedRules],
  )
  const presets = useMemo(
    () => (useStoreState ? activePresets : loadedBoardId === boardId ? loadedPresets : {}),
    [useStoreState, activePresets, loadedBoardId, boardId, loadedPresets],
  )

  const resolvedRules = useMemo(() => resolvedAlertRules(rules, configBases), [rules, configBases])

  const alertSummaries = useMemo<BoardAlertRowSummary[]>(
    () =>
      ALERT_PRESET_METRICS.map((metric) => {
        const presetRules = resolvedRules.filter(
          (rule) => rule.controlId === metric && isPresetAlertRule(rule),
        )
        const ownCount = customRulesForControl(rules, metric).filter((rule) => rule.enabled).length
        const own = ownCount > 0 ? `${ownCount} own alert${ownCount === 1 ? '' : 's'}` : null
        const presetSummary = formatSummary(metric, presetRules)
        const summary =
          presetSummary && own ? `${presetSummary} + ${own}` : (presetSummary ?? own ?? 'Off')
        return { metric, summary }
      }),
    [resolvedRules, rules, formatSummary],
  )

  const applyPreset = useCallback(
    async (metric: AlertPresetMetric, intent: AlertPresetIntent) => {
      if (!boardId) return
      setPresetError(null)
      try {
        await applyAlertPreset(boardId, metric, intent)
        await syncBoard(boardId)
      } catch (err) {
        setPresetError(errorMessage(err, 'Unable to save Alert Preset.'))
      }
    },
    [boardId, syncBoard],
  )

  const controller = useMemo<MetricAlertsController | null>(() => {
    if (!board || !boardId || !activeMetric) return null
    const controlId = activeMetric
    const metricRules = customRulesForControl(rules, controlId)
    const ruleSnapshot = resolvedRules
      .filter((rule) => rule.controlId === controlId)
      .map(toTestRule)
    const presetRules = resolvedRules
      .filter((rule) => rule.controlId === controlId && isPresetAlertRule(rule))
      .map(toTestRule)
    const preset = alertPresetState(presets[activeMetric])
    const geigerSound = preset.geiger
      ? formatGeigerAlertSound(preset.geiger)
      : (rules.find(
          (rule) =>
            rule.controlId === controlId &&
            isPresetAlertRule(rule) &&
            parseGeigerAlertSound(rule.spec),
        )?.spec ?? null)
    const matchBoardConfig = preset.match ? { [activeMetric]: true } : {}
    const batteryConfig =
      controlId === 'battery' ? validBatteryConfig(board.batteryConfig ?? null) : null

    return {
      metric: activeMetric,
      error,
      presetError,
      controlId,
      level: preset.level,
      rules: metricRules,
      ruleSnapshot,
      presetRules,
      configBases,
      topSpeedKmh: boardTopSpeedKmh(board),
      hasBatteryConfig: boardHasBatteryConfig(board),
      batteryConfig,
      matchBoardConfig,
      setMatchBoardConfig: (enabled) => {
        void applyPreset(activeMetric, { match: enabled })
      },
      geigerSound,
      setGeigerSound: (spec) => {
        const geiger = parseGeigerAlertSound(spec)
        if (geiger) void applyPreset(activeMetric, { geiger })
      },
      setLevel: (level) => {
        void applyPreset(activeMetric, { level })
      },
      addRule: async (draft) => {
        setError(null)
        const rule: AlertRule = {
          boardId,
          id: generateId(),
          controlId,
          enabled: true,
          createdAt: Date.now(),
          ...draft,
        }
        try {
          await upsertAlertRule(rule)
          await syncBoard(boardId)
        } catch (err) {
          setError(errorMessage(err, 'Unable to save Alert Rule.'))
          throw err
        }
      },
      updateRule: async (id, draft) => {
        setError(null)
        const existing = rules.find((r) => r.id === id)
        if (!existing) return
        try {
          await upsertAlertRule({ ...existing, ...draft })
          await syncBoard(boardId)
        } catch (err) {
          setError(errorMessage(err, 'Unable to save Alert Rule.'))
          throw err
        }
      },
      toggleRule: async (id) => {
        setError(null)
        const existing = rules.find((r) => r.id === id)
        if (!existing) return
        try {
          await setAlertRuleEnabled(boardId, id, !existing.enabled)
          await syncBoard(boardId)
        } catch (err) {
          setError(errorMessage(err, 'Unable to update Alert Rule.'))
          throw err
        }
      },
      removeRule: async (id) => {
        setError(null)
        try {
          await deleteAlertRule(boardId, id)
          await syncBoard(boardId)
        } catch (err) {
          setError(errorMessage(err, 'Unable to delete Alert Rule.'))
          throw err
        }
      },
    }
  }, [
    board,
    boardId,
    activeMetric,
    rules,
    resolvedRules,
    presets,
    error,
    presetError,
    configBases,
    applyPreset,
    syncBoard,
  ])

  return { alertSummaries, controller }
}
