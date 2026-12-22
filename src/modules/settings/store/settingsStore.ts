import { dequal } from 'dequal'
import { create } from 'zustand'
import {
  addCompanionPresenceBoard,
  getCompanionPresenceBoards,
  getSettings,
  NAVIGATION_REROUTE_DISTANCE,
  removeCompanionPresenceBoard,
  setCompanionPresenceEnabled,
  updateSetting,
  type AppSettings,
  type CompanionPresenceBoard,
} from 'vescape-core'
import { DEFAULT_HISTORY_METRIC_HOT_RANGES } from '@/modules/history/lib/metricColorScale'
import { DEFAULT_RIDE_SPLIT_GAP_MINUTES } from '@/modules/history/lib/sessions'
import {
  DEFAULT_SATELLITE_IMAGERY_OPACITY,
  DEFAULT_SATELLITE_MAP_IMAGERY_OPACITY,
  DEFAULT_SATELLITE_IMAGERY_SATURATION,
} from '@/modules/map/constants/satelliteDarkMapStyle'

const DEFAULTS: AppSettings = {
  liveHistoryLimit: 5,
  autoConnect: true,
  autoRecording: true,
  selectedBoardId: null,
  lastGpsLatitude: null,
  lastGpsLongitude: null,
  directionPointLatitude: null,
  directionPointLongitude: null,
  movingSpeedThresholdKmh: 3,
  rideSplitGapMinutes: DEFAULT_RIDE_SPLIT_GAP_MINUTES,
  distanceUnit: 'km',
  temperatureUnit: 'celsius',
  timeFormat: '24h',
  dateFormat: 'dmy',
  themeMode: 'system',
  mapStyleKey: 'onedark',
  satelliteOverlayEnabled: true,
  satelliteImageryOpacity: DEFAULT_SATELLITE_IMAGERY_OPACITY,
  satelliteMapImageryOpacity: DEFAULT_SATELLITE_MAP_IMAGERY_OPACITY,
  satelliteImagerySaturation: DEFAULT_SATELLITE_IMAGERY_SATURATION,
  hideTelemetryMapDetails: true,
  showHistoryMapMarkers: false,
  showPlacesOnMap: true,
  navigationRerouteDistanceMeters: NAVIGATION_REROUTE_DISTANCE.defaultMeters,
  mapOrientationMode: 'northUp',
  historyMetricGradientsEnabled: true,
  historyMetricHotRanges: DEFAULT_HISTORY_METRIC_HOT_RANGES,
  socEstimateWindowSeconds: 20,
  boardMoveStrengthPercent: 60,
  connectionSoundsEnabled: true,
  soundPack: 'arc',
  audioSource: 'alarm',
  voice: 'matching',
  voiceLevel: 'standard',
  speedScaledVolumeEnabled: true,
  speedScaledVolumeMinPercent: 40,
  speedScaledVolumeMinSpeedKmh: 10,
  speedScaledVolumeMaxSpeedKmh: 35,
  weatherRainAlertLevel: 'normal',
  weatherWindAlertLevel: 'normal',
  companionPresenceEnabled: false,
  boardWarningsEnabled: true,
  vescFaultCollectionEnabled: true,
  companionPresenceCooldownMinutes: 60,
  autoCloseEnabled: false,
  autoCloseDelayMinutes: 15,
  syncRidesBannerDismissed: false,
  telemetryPollRateHz: 20,
  wearPushRateHz: 4,
  wearAutoLaunchOnConnect: true,
  wearNavArrowEnabled: false,
  wearTelemetryTrailEnabled: true,
  wearTelemetryGroupEnabled: true,
  wearTelemetryRouteEnabled: true,
  wearStreetMapEnabled: true,
  wearMapGaugesPercent: 60,
  wearTiltRatePercent: 20,
  legalPolicy: null,
  dismissedCommunityMessageIds: [],
  pinnedBoardControls: [],
}

interface SettingsState extends AppSettings {
  loaded: boolean
  loadError: string | null
  writeError: string | null
  companionPresenceBoards: CompanionPresenceBoard[]
  load: () => Promise<void>
  set: <K extends Exclude<keyof AppSettings, 'legalPolicy'>>(
    key: K,
    value: AppSettings[K],
  ) => Promise<void>
  setCompanionPresence: (enabled: boolean) => Promise<void>
  addCompanionBoard: (boardId: string) => Promise<void>
  removeCompanionBoard: (boardId: string) => Promise<void>
}

export function useLiveWindowMs(): number {
  return useSettingsStore((s) => s.liveHistoryLimit) * 60_000
}

export function getLiveWindowMs(): number {
  return useSettingsStore.getState().liveHistoryLimit * 60_000
}

function assertSettingsAvailable(loaded: boolean): void {
  if (!loaded) throw new Error('Settings are unavailable')
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  ...DEFAULTS,
  loaded: false,
  loadError: null,
  writeError: null,
  companionPresenceBoards: [],

  async load() {
    try {
      const [s, companionPresenceBoards] = await Promise.all([
        getSettings(),
        getCompanionPresenceBoards(),
      ])
      const next: AppSettings = {
        ...s,
        autoConnect: s.companionPresenceEnabled ? true : s.autoConnect,
      }
      const prev = get()
      const patch: Partial<SettingsState> = {}
      for (const key of Object.keys(next) as (keyof AppSettings)[]) {
        if (!dequal(prev[key], next[key])) patch[key] = next[key] as never
      }
      if (!dequal(prev.companionPresenceBoards, companionPresenceBoards)) {
        patch.companionPresenceBoards = companionPresenceBoards
      }
      if (!prev.loaded) patch.loaded = true
      if (prev.loadError) patch.loadError = null
      if (Object.keys(patch).length > 0) set(patch)
    } catch {
      set({
        loaded: false,
        loadError: 'Settings could not be read. Restart Vescape before changing settings.',
      })
    }
  },

  set(key, value) {
    const operation = (async () => {
      set({ writeError: null })
      try {
        assertSettingsAvailable(get().loaded)
        if (key === 'autoConnect' && value === false && get().companionPresenceEnabled) return
        await updateSetting(key, value)
        set({ [key]: value })
      } catch (error) {
        set({ writeError: 'Setting could not be saved. Try again.' })
        throw error
      }
    })()
    // intentional-suppression: settings write error is rendered by AppStorageFailureBanner
    void operation.catch(() => undefined)
    return operation
  },

  async setCompanionPresence(enabled) {
    assertSettingsAvailable(get().loaded)
    await setCompanionPresenceEnabled(enabled)
    const companionPresenceBoards = await getCompanionPresenceBoards()
    set({
      companionPresenceEnabled: enabled,
      companionPresenceBoards,
      ...(enabled ? { autoConnect: true } : {}),
    })
  },

  async addCompanionBoard(boardId) {
    assertSettingsAvailable(get().loaded)
    await addCompanionPresenceBoard(boardId)
    const companionPresenceBoards = await getCompanionPresenceBoards()
    set({ companionPresenceBoards, companionPresenceEnabled: companionPresenceBoards.length > 0 })
  },

  async removeCompanionBoard(boardId) {
    assertSettingsAvailable(get().loaded)
    await removeCompanionPresenceBoard(boardId)
    const companionPresenceBoards = await getCompanionPresenceBoards()
    set({ companionPresenceBoards })
  },
}))
