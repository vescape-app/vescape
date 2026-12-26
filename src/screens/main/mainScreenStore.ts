import { create } from 'zustand'

import type { MediaHistoryAsset } from '@/modules/history/lib/mediaHistory'
import type { HistoryMetricKey } from '@/modules/history/lib/metricColorScale'
import type { HistorySession } from '@/modules/history/lib/sessions'
import type { MapSelection } from '@/modules/map/lib/mapSelection'
import type { MainViewState } from '@/screens/main/mainViewState'
import type { OffscreenMapIndicatorState } from '@/screens/main/map/offscreenMapIndicators'

export type MapSelector = 'navigation' | 'style'

interface AddPanel {
  kind: 'add'
  zoomed: boolean
}

interface TargetPanel {
  kind: 'target'
  target: MapSelection
  editing: boolean
}

type MapBasePanel =
  { kind: 'search'; over: TargetPanel | null } | { kind: 'filter' } | AddPanel | TargetPanel

export type MapPanel = MapBasePanel | { kind: MapSelector; over: AddPanel | TargetPanel | null }

export type HistoryTab = 'history' | 'favorites'

export interface TrimRange {
  startMs: number
  endMs: number
}

interface MainScreenState {
  mode: MainViewState
  mapPanel: MapPanel | null
  activeNavigationTarget: MapSelection | null
  offscreenMapIndicators: OffscreenMapIndicatorState[]
  perspectiveEnabled: boolean
  historyTab: HistoryTab
  openFavoriteId: string | null
  sessionBeforeFavorites: HistorySession | null
  historySheetVisible: boolean
  historyPanelHeight: number
  historyMediaAssets: MediaHistoryAsset[]
  openMediaAssetId: string | null
  trimRange: TrimRange | null
  trimSeed: TrimRange | null
  trimFavoriteId: string | null
  activeHistoryMapMetric: HistoryMetricKey
}

interface MainScreenActions {
  reset: () => void
  enterMode: (mode: MainViewState) => void
  openMapPanel: (panel: MapBasePanel) => void
  toggleMapSelector: (selector: MapSelector) => void
  updateTargetPanel: (update: (panel: TargetPanel) => TargetPanel) => void
  dismissTop: () => MapPanel | null
  dismissTransientPanel: () => void
  setActiveNavigationTarget: (target: MapSelection | null) => void
  setOffscreenMapIndicators: (indicators: OffscreenMapIndicatorState[]) => void
  setPerspectiveEnabled: (enabled: boolean) => void
  setHistoryTab: (tab: HistoryTab) => void
  openFavorite: (id: string) => void
  closeFavorite: () => void
  setSessionBeforeFavorites: (session: HistorySession | null) => void
  setHistorySheetVisible: (visible: boolean) => void
  setHistoryPanelHeight: (height: number) => void
  setHistoryMediaAssets: (assets: MediaHistoryAsset[]) => void
  setOpenMediaAssetId: (id: string | null) => void
  beginTrim: (range: TrimRange, favoriteId?: string | null) => void
  setTrimRange: (range: TrimRange) => void
  endTrim: () => void
  setActiveHistoryMapMetric: (metric: HistoryMetricKey) => void
}

const NO_TRIM = { trimRange: null, trimSeed: null, trimFavoriteId: null }

const CLOSED_HISTORY = {
  ...NO_TRIM,
  historyTab: 'history',
  openFavoriteId: null,
  sessionBeforeFavorites: null,
  historySheetVisible: false,
  openMediaAssetId: null,
} as const

const initialState: MainScreenState = {
  ...CLOSED_HISTORY,
  mode: 'telemetry',
  mapPanel: null,
  activeNavigationTarget: null,
  offscreenMapIndicators: [],
  perspectiveEnabled: true,
  historyPanelHeight: 0,
  historyMediaAssets: [],
  activeHistoryMapMetric: 'speed',
}

export function selectAddPanel({ mapPanel }: MainScreenState): AddPanel | null {
  const panel = mapPanel && 'over' in mapPanel ? mapPanel.over : mapPanel
  return panel?.kind === 'add' ? panel : null
}

export function selectTargetPanel({ mapPanel }: MainScreenState): TargetPanel | null {
  const panel = mapPanel && 'over' in mapPanel ? mapPanel.over : mapPanel
  return panel?.kind === 'target' ? panel : null
}

export const useMainScreenStore = create<MainScreenState & MainScreenActions>((set, get) => ({
  ...initialState,

  reset() {
    set(initialState)
  },

  enterMode(mode) {
    set((state) =>
      mode === 'telemetry'
        ? { ...CLOSED_HISTORY, mode, mapPanel: null }
        : { mode, mapPanel: selectTargetPanel(state) },
    )
  },

  openMapPanel(panel) {
    set({ mapPanel: panel })
  },

  toggleMapSelector(selector) {
    set((state) => {
      const over = selectAddPanel(state) ?? selectTargetPanel(state)
      return { mapPanel: state.mapPanel?.kind === selector ? over : { kind: selector, over } }
    })
  },

  updateTargetPanel(update) {
    set((state) => {
      const panel = selectTargetPanel(state)
      if (!panel || !state.mapPanel) return state
      const next = update(panel)
      if (next === panel) return state
      return { mapPanel: 'over' in state.mapPanel ? { ...state.mapPanel, over: next } : next }
    })
  },

  dismissTop() {
    const { mapPanel } = get()
    if (mapPanel) set({ mapPanel: 'over' in mapPanel ? mapPanel.over : null })
    return mapPanel
  },

  dismissTransientPanel() {
    const kind = get().mapPanel?.kind
    if (kind !== 'add' && kind !== 'target') get().dismissTop()
  },

  setActiveNavigationTarget(target) {
    set({ activeNavigationTarget: target })
  },

  setOffscreenMapIndicators(indicators) {
    set({ offscreenMapIndicators: indicators })
  },

  setPerspectiveEnabled(enabled) {
    set({ perspectiveEnabled: enabled })
  },

  setHistoryTab(tab) {
    set((state) =>
      state.historyTab === tab
        ? state
        : { ...NO_TRIM, historyTab: tab, historySheetVisible: false, openFavoriteId: null },
    )
  },

  openFavorite(id) {
    set({ ...NO_TRIM, openFavoriteId: id, historySheetVisible: false })
  },

  closeFavorite() {
    set((state) => (state.openFavoriteId === null ? state : { openFavoriteId: null }))
  },

  setSessionBeforeFavorites(session) {
    set({ sessionBeforeFavorites: session })
  },

  setHistorySheetVisible(visible) {
    set({ historySheetVisible: visible })
  },

  setHistoryPanelHeight(height) {
    set((state) => (state.historyPanelHeight === height ? state : { historyPanelHeight: height }))
  },

  setHistoryMediaAssets(assets) {
    set({ historyMediaAssets: assets })
  },

  setOpenMediaAssetId(id) {
    set({ openMediaAssetId: id })
  },

  beginTrim(range, favoriteId = null) {
    set({ trimRange: range, trimSeed: range, trimFavoriteId: favoriteId })
  },

  setTrimRange(range) {
    set((state) =>
      state.trimRange &&
      state.trimRange.startMs === range.startMs &&
      state.trimRange.endMs === range.endMs
        ? state
        : { trimRange: range },
    )
  },

  endTrim() {
    set((state) => (state.trimRange === null ? state : NO_TRIM))
  },

  setActiveHistoryMapMetric(metric) {
    set((state) =>
      state.activeHistoryMapMetric === metric ? state : { activeHistoryMapMetric: metric },
    )
  },
}))
