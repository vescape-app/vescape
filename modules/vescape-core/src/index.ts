/**
 * @parity /modules/vescape-core/ios/VescapeCoreModule.swift
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt
 */

import { requireNativeModule, type EventSubscription } from 'expo-modules-core'

import { smokeFakeScan } from './smokeFakeScan'
import { decodeBmsSeriesFrames, type BmsSeriesFrame } from './bmsSeries'

export type { BmsSeriesFrame } from './bmsSeries'

export interface DeviceFoundEvent {
  id: string
  name: string
  rssi: number
  serviceUUIDs: string[]
}

export interface DeviceLostEvent {
  id: string
}

export interface ErrorEvent {
  message: string
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/AccessoryDiscovery.kt
 * @parity /modules/vescape-core/ios/accessory/AccessoryDiscovery.swift
 */
export interface AccessoryDeviceEvent {
  id: string
  name: string | null
  rssi: number
}

export interface AccessoryScanErrorEvent {
  error: 'bluetooth-unavailable' | 'scan-failed'
}

/**
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/battery/ExternalBatteryLink.kt `ExternalBatteryPhase`
 * @parity /modules/vescape-core/core/swift/battery/ExternalBatteryLink.swift `ExternalBatteryPhase`
 */
export type ExternalBatteryPhase = 'idle' | 'connecting' | 'live'

/**
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/battery/ExternalBatteryLink.kt `ExternalBatteryError`
 * @parity /modules/vescape-core/core/swift/battery/ExternalBatteryLink.swift `ExternalBatteryError`
 */
export type ExternalBatteryError =
  'bluetooth-unavailable' | 'connect-failed' | 'disconnected' | 'profile-missing' | 'timeout'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/externalbattery/ExternalBatterySessionManager.kt `onFound`
 * @parity /modules/vescape-core/ios/externalbattery/ExternalBatterySessionController.swift `onFound`
 */
export interface ExternalBatteryDeviceEvent {
  id: string
  name: string | null
  type: string
  typeLabel: string
  rssi: number
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/externalbattery/ExternalBatteryScanner.kt
 * @parity /modules/vescape-core/ios/externalbattery/ExternalBatteryScanner.swift
 */
export interface ExternalBatteryScanErrorEvent {
  error: 'bluetooth-unavailable' | 'scan-failed'
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/externalbattery/ExternalBatterySessionManager.kt `describe`
 * @parity /modules/vescape-core/ios/externalbattery/ExternalBatterySessionController.swift `describe`
 */
export interface ExternalBatteryConnection {
  phase: ExternalBatteryPhase
  error: ExternalBatteryError | null
  reading: { capturedAtMs: number; cellVoltages: number[] } | null
  rssi: number | null
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/externalbattery/ExternalBatterySessionManager.kt `publish`
 * @parity /modules/vescape-core/ios/externalbattery/ExternalBatterySessionController.swift `publish`
 */
export interface ExternalBattery extends ExternalBatteryConnection {
  id: string
  name: string
  type: string
  typeLabel: string | null
  boardId: string | null
  linked: boolean
}

export interface ExternalBatteryCandidate extends ExternalBatteryConnection {
  deviceId: string
  type: string
}

export interface ExternalBatteryStateEvent {
  batteries: ExternalBattery[]
  candidate: ExternalBatteryCandidate | null
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/AccessoryProtocol.kt `TYPE_GROUND_CLEARANCE`
 * @parity /modules/vescape-core/ios/accessory/AccessoryProtocol.swift `typeGroundClearance`
 */
export type AccessoryCapabilityType = 'ground_clearance' | 'brake_light'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/AccessoryProtocol.kt `AccessoryCompatibility`
 * @parity /modules/vescape-core/ios/accessory/AccessoryProtocol.swift `AccessoryCompatibility`
 */
export type AccessoryCompatibility =
  'supported' | 'unsupported-version' | 'unsupported-capabilities'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/AccessoryProtocol.kt `AccessoryCapability`
 * @parity /modules/vescape-core/ios/accessory/AccessoryProtocol.swift `AccessoryCapability`
 */
export interface AccessoryCapability {
  id: string
  type: AccessoryCapabilityType | (string & {})
  supported: boolean
  unit: string | null
  rangeMin: number | null
  rangeMax: number | null
  ratesHz: number[]
  /**
   * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/AccessorySessionManager.kt `describeCapability`
   * @parity /modules/vescape-core/ios/accessory/AccessorySessionController.swift `describeCapability`
   */
  enabled?: boolean
  /**
   * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/AccessorySessionManager.kt `describeCapability`
   * @parity /modules/vescape-core/ios/accessory/AccessorySessionController.swift `describeCapability`
   */
  samplingRateHz?: number | null
  /**
   * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/AccessorySessionManager.kt `describeCapability`
   * @parity /modules/vescape-core/ios/accessory/AccessorySessionController.swift `describeCapability`
   */
  selectedRateHz?: number | null
  calibration?: GroundClearanceCalibration | null
  measuring?: boolean
  /**
   * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/BrakeLight.kt `describe`
   * @parity /modules/vescape-core/ios/accessory/BrakeLight.swift `describe`
   */
  brakeLight?: BrakeLightSettings
  lightMode?: BrakeLightMode | null
  lightPreview?: BrakeLightMode | null
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/GroundClearance.kt `GroundClearanceDirection`
 * @parity /modules/vescape-core/ios/accessory/GroundClearance.swift `GroundClearanceDirection`
 */
export type GroundClearanceDirection = 'nose' | 'tail'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/BrakeLight.kt `BrakeLightSettings`
 * @parity /modules/vescape-core/ios/accessory/BrakeLight.swift `BrakeLightSettings`
 */
export interface BrakeLightSettings {
  sensitivity: number
  parked: 'off' | 'glow'
}
/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/BrakeLight.kt `MODES`
 * @parity /modules/vescape-core/ios/accessory/BrakeLight.swift `modes`
 */
export type BrakeLightMode = 'riding' | 'braking' | 'hard_braking' | 'not_riding'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/GroundClearance.kt `GroundClearanceProblem`
 * @parity /modules/vescape-core/ios/accessory/GroundClearance.swift `GroundClearanceProblem`
 */
export type GroundClearanceProblem =
  | 'not-a-number'
  | 'near-not-below-far'
  | 'unknown-direction'
  | 'strength-out-of-bounds'
  | 'outside-declared-range'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/GroundClearance.kt `GroundClearanceCalibration`
 * @parity /modules/vescape-core/ios/accessory/GroundClearance.swift `GroundClearanceCalibration`
 */
export interface GroundClearanceCalibration {
  nearCm: number
  farCm: number
  direction: GroundClearanceDirection | (string & {})
  strengthPercent: number
  problem: GroundClearanceProblem | null
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/GroundClearance.kt `GroundClearanceRelease`
 * @parity /modules/vescape-core/ios/accessory/GroundClearance.swift `GroundClearanceRelease`
 */
export type GroundClearanceRelease =
  | 'disabled'
  | 'not-riding'
  | 'no-link'
  | 'not-calibrated'
  | 'stale'
  | 'out-of-range'
  | 'sensor-error'
  | 'board-untrusted'
  | 'board-stale'
  | 'contested'
  | 'board-move'
  | 'manual-tilt'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `groundClearanceTiltState`
 * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `groundClearanceTiltState`
 */
export interface GroundClearanceTiltState {
  bound: boolean
  driving: boolean
  release: GroundClearanceRelease | null
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/AccessorySession.kt `AccessoryReadingStatus`
 * @parity /modules/vescape-core/ios/accessory/AccessorySession.swift `AccessoryReadingStatus`
 */
export type AccessoryReadingStatus = 'ok' | 'out_of_range' | 'error'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/ClearancePreviewLog.kt
 * @parity /modules/vescape-core/ios/accessory/ClearancePreviewLog.swift
 */
export interface ClearancePreviewDiagnostics {
  segments: number[][]
  deliveredHz: number
  dropped: number
  invalid: number
  samples: number
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/AccessorySessionManager.kt `onReading`
 * @parity /modules/vescape-core/ios/accessory/AccessorySessionController.swift `onReading`
 */

export interface AccessoryReadingEvent {
  /**
   * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/GroundClearance.kt `acceptReading`
   * @parity /modules/vescape-core/ios/accessory/GroundClearance.swift `acceptReading`
   */
  tiltPreviewPercent?: number | null
  diagnostics?: ClearancePreviewDiagnostics | null
  accessoryId: string
  capabilityId: string
  seq: number
  sampleTimeMs: number
  status: AccessoryReadingStatus
  valueCm: number | null
  staleAfterMs: number
}

export interface GroundClearanceSaveResult {
  saved: boolean
  problem: GroundClearanceProblem | 'unknown-capability' | 'storage-unavailable' | null
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/AccessoryProtocol.kt `AccessoryManifest`
 * @parity /modules/vescape-core/ios/accessory/AccessoryProtocol.swift `AccessoryManifest`
 */
export interface AccessoryManifest {
  accessoryId: string
  name: string
  firmwareVersion: string
  protocolVersion: number | null
  supportedVersions: number[]
  compatibility: AccessoryCompatibility
  capabilities: AccessoryCapability[]
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/AccessoryProtocol.kt `AccessoryHandshakeError`
 * @parity /modules/vescape-core/ios/accessory/AccessoryProtocol.swift `AccessoryHandshakeError`
 */
export type AccessoryInspectionError =
  | 'malformed'
  | 'invalid'
  | 'session-mismatch'
  | 'oversized'
  | 'invalid-utf8'
  | 'bluetooth-unavailable'
  | 'connect-failed'
  | 'service-missing'
  | 'write-failed'
  | 'timeout'
  | 'cancelled'
  | 'busy'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/AccessoryDiscovery.kt `payload`
 * @parity /modules/vescape-core/ios/accessory/AccessoryDiscovery.swift `payload`
 */
export interface AccessoryInspection {
  deviceId: string
  advertisedName: string | null
  manifest: AccessoryManifest | null
  error: AccessoryInspectionError | null
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/AccessoryLink.kt `AccessoryLinkPhase`
 * @parity /modules/vescape-core/ios/accessory/AccessoryLink.swift `AccessoryLinkPhase`
 */
export type AccessoryLinkPhase =
  'idle' | 'connecting' | 'handshaking' | 'connected' | 'unavailable' | 'incompatible'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/AccessorySessionManager.kt `buildSnapshot`
 * @parity /modules/vescape-core/ios/accessory/AccessorySessionController.swift `snapshot`
 */
export interface SavedAccessory {
  accessoryId: string
  name: string
  firmwareVersion: string
  protocolVersion: number | null
  deviceId: string | null
  enrolledAt: number
  lastConnectedAt: number | null
  phase: AccessoryLinkPhase
  error: string | null
  compatibility: AccessoryCompatibility | null
  capabilities: AccessoryCapability[]
  capabilitiesChanged: boolean
  leaseHeldMs: number | null
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/accessory/AccessorySessionManager.kt `publish`
 * @parity /modules/vescape-core/ios/accessory/AccessorySessionController.swift `publish`
 */
export interface AccessoryStateEvent {
  accessories: SavedAccessory[]
}

export interface AccessoryEnrollment {
  accessoryId: string | null
  error: AccessoryInspectionError | 'storage-unavailable' | null
}

/**
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/location/LocationSnapshot.kt `LocationSnapshot`
 * @parity /modules/vescape-core/core/swift/location/TelemetryLocationCapture.swift `TelemetryLocationCapture`
 * @parity /modules/vescape-core/ios/telemetry/TelemetryPipeline.swift `map`
 */
export interface LocationEvent {
  latitude: number
  longitude: number
  speedMps: number | null
  bearingDeg: number | null
  courseDeg: number | null
  courseSourceTimestamp: number | null
  accuracyM: number | null
  altitudeM: number | null
  timestamp: number
  precise: boolean
  trailReset?: boolean
}

/**
 * @parity /modules/vescape-core/core/swift/connection/BoardPhase.swift `BoardPhase`
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardPhase.kt `BoardPhase`
 * @platform-diff `disconnecting` is Android-only: iOS stops straight to `idle`/`error`, so JS must
 * treat it as optional.
 */
export type SessionStatus =
  | 'idle'
  | 'connecting'
  | 'discovering'
  | 'subscribing'
  | 'waiting_for_telemetry'
  | 'connected'
  | 'stale'
  | 'reconnecting'
  | 'rescanning'
  | 'disconnecting'
  | 'error'
export type BoardStatus = SessionStatus
export type GpsStatus = 'idle' | 'active'
/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardDiscovery.kt `phase`
 * @parity /modules/vescape-core/ios/protocol/VescGattClient.swift `ScanBlock`
 */
export type ScanStatus = 'idle' | 'scanning' | 'bluetooth-off' | 'unauthorized' | 'error'

export interface FiredAlert {
  ruleId: string
  controlId: string
  value: number
  threshold: number
  thresholdMax: number | null
  spec: string
  rangeDepth?: number | null
  firedAt: number
}

export type BoardTransport = 'direct' | number

export type BoardProbeOutcome = 'resolved' | 'needs-pick' | 'none'

export interface BoardCandidate {
  transport: BoardTransport
  hasBms: boolean
  vescFirmwareVersion?: string | null
  refloatVersion?: string | null
  refloatBaseVersion?: string | null
}

export interface BoardProbeResult {
  outcome: BoardProbeOutcome
  transport: BoardTransport | null
  candidates: BoardCandidate[]
}

/**
 * @parity /modules/vescape-core/core/swift/connection/BoardTransportDetector.swift `emitProgress`
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardTransportDetector.kt `emitProgress`
 */
export type BoardProbeStep =
  | 'connecting'
  | 'handshake'
  | 'pinging'
  | 'probing'
  | 'bms'
  | 'identity'
  | 'session'
  | 'config'
  | 'motor-config'
  | 'completed'
  | 'failed'

export interface BoardProbeProgressEvent {
  probeId?: string
  step: BoardProbeStep
  elapsedMs: number
  transport?: BoardTransport
  canIds?: number[]
}

/**
 * @parity /modules/vescape-core/core/swift/runtime/BoardSession.swift `LinkIntegrity`
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/runtime/BoardSession.kt `LinkIntegrity`
 */
export type LinkIntegrity = 'unknown' | 'checking' | 'trusted' | 'outdated' | 'mismatched'

export interface BoardLink {
  linkVersion?: 4
  bleId: string
  transport: BoardTransport
  hasBms?: boolean
  vescFirmwareVersion?: string
  refloatVersion?: string
  refloatBaseVersion?: string
}

export interface Board {
  id: string
  name: string
  description: string | null
  /**
   * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `normalizePersonalization`
   * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/AppDataRepository.kt `normalizePersonalization`
   */
  personalization?: { railId: string; railColorId: string }
  createdAt: number
  deletedAt: number | null
  batteryConfig: BatteryConfig | null
  lastBattery?: LastBattery | null
  lastOdometer?: LastOdometer | null
  /**
   * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `normalizeStringList`
   * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/AppDataRepository.kt `normalizeStringList`
   */
  dismissedWarnings?: string[]
  /**
   * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `composeBoard`
   * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/AppDataRepository.kt `toMap`
   */
  ignoredConfigChangeFields?: string[]
  topSpeedKmh?: number
  alertPresetsOnboarded?: boolean
  /**
   * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `composeBoard`
   * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/AppDataRepository.kt `toMap`
   */
  legalMode?: { enabled: boolean }
  link: BoardLink | null
}

export type BoardInput = Omit<Board, 'deletedAt'>

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/AppDataRepository.kt `initialAlertRows`
 * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `initialAlertRows`
 */
export interface InitialBoardAlerts {
  presets: Partial<Record<AlertPresetMetric, string>>
  rules: AlertRule[]
}

export interface LastBattery {
  percent: number
  voltage: number | null
  at: number
}

/**
 * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `decodeLastOdometer`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/AppDataRepository.kt `decodeLastOdometer`
 */
export interface LastOdometer {
  meters: number
  at: number
}

export type BatteryConfig = BatteryPresetConfig | BatteryManualConfig

export interface BatteryPresetConfig {
  mode: 'preset'
  cellPresetId: string
  seriesCount: number
  parallelCount: number
}

export interface BatteryManualConfig {
  mode: 'manual'
  minVoltage: number
  maxVoltage: number
}

export type AlertSpec = string

/**
 * @parity /modules/vescape-core/ios/alerts/AlertAudioPlayer.swift `alertCategorySingle`, `alertCategoryGeiger`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `ALERT_CATEGORY_SINGLE`, `ALERT_CATEGORY_GEIGER`
 */
export type AlertSoundCategory = 'single' | 'geiger'

export interface AlertSound {
  name: string
  uri: string
  category: AlertSoundCategory
}

/**
 * @parity /modules/vescape-core/ios/alerts/AlertTestSession.swift `alertTestRule`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertTestSession.kt `toAlertTestRule`
 */
export interface AlertTestRule {
  id: string
  controlId: string
  threshold: number
  thresholdMax: number | null
  spec: AlertSpec
  repeatEverySeconds: number | null
}

// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/DatabaseEntities.kt `AlertRuleEntity`
// @parity /modules/vescape-core/core/swift/alerts/AlertEngine.swift `AlertRule`
export interface AlertRule {
  boardId: string
  id: string
  controlId: string
  threshold: number
  thresholdMax: number | null
  thresholdRule?:
    | { kind: 'fixed' }
    | {
        kind: 'config-relative'
        fieldId: string
        thresholdOffset: number
        thresholdMaxOffset: number | null
      }
  enabled: boolean
  spec: AlertSpec
  createdAt: number
  repeatEverySeconds: number | null
}

/**
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/alerts/AlertEngine.kt `ALERT_REPEAT_MIN_SECONDS`
 * @parity /modules/vescape-core/core/swift/alerts/AlertEngine.swift `alertRepeatMinSeconds`
 */
export const ALERT_REPEAT_MIN_SECONDS = 3

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertSoundString.kt `ALERT_BEEP_COUNT_RANGE`
 * @parity /modules/vescape-core/ios/alerts/AlertSoundString.swift `alertBeepCountRange`
 */
export const ALERT_BEEP_COUNT_RANGE = { min: 1, max: 5 } as const

export const ALERT_BEEP_COUNT_DEFAULT = 1

// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/DatabaseEntities.kt `PlaceEntity`
// @parity /modules/vescape-core/ios/telemetry/PrivacyZonePersistence.swift `PersistedPlace`
export type PlacePreset = 'home' | 'work' | 'custom'

export type PlaceIcon =
  | 'pin'
  | 'home'
  | 'work'
  | 'friends'
  | 'charging'
  | 'workshop'
  | 'coffee'
  | 'food'
  | 'bar'
  | 'shop'
  | 'school'
  | 'park'
  | 'gym'
  | 'star'

export interface Place {
  id: string
  preset: PlacePreset
  name: string
  icon: PlaceIcon
  centerLatitude: number
  centerLongitude: number
  privacyZoneEnabled: boolean
  privacyRadiusMeters: number
  createdAt: number
  updatedAt: number
}

/**
 * @parity /modules/vescape-core/ios/mappoints/MapPointApi.swift
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/mappoints/MapPointApi.kt
 */
export type MapPointCategory =
  'drop' | 'bonk' | 'nose_slide' | 'trail_entry' | 'viewpoint' | 'charging'

export type MapPointReaction = 'up' | 'down'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/mappoints/MapPointApi.kt `mapPoint`
 * @parity /modules/vescape-core/ios/mappoints/MapPointApi.swift `mapPoint`
 */
export interface MapPoint {
  id: string
  category: MapPointCategory
  latitude: number
  longitude: number
  name: string | null
  description: string | null
  score: number
  myReaction: MapPointReaction | null
  ownedByMe: boolean
  distanceMeters: number
  createdAt: string
  updatedAt: string
}

export interface NearbyMapPoints {
  items: MapPoint[]
  truncated: boolean
}

export interface MapPointValues {
  category: MapPointCategory
  latitude: number
  longitude: number
  name?: string | null
  description?: string | null
}

export type MapPointPatch = Partial<MapPointValues>

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/mappoints/MapPointApi.kt `MapPointApiException`
 * @parity /modules/vescape-core/ios/mappoints/MapPointApi.swift `MapPointApiError`
 */
export type MapPointErrorCode =
  | 'MAP_POINT_SIGN_IN_REQUIRED'
  | 'MAP_POINT_NOT_YOURS'
  | 'MAP_POINT_GONE'
  | 'MAP_POINT_REFUSED'
  | 'MAP_POINT_UNREACHABLE'

/**
 * @parity /modules/vescape-core/ios/riderprofiles/RiderProfileApi.swift
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/riderprofiles/RiderProfileApi.kt
 */
export interface RiderProfile {
  accountId: string
  nick: string
  nationality: string | null
}

/**
 * @parity /modules/vescape-core/ios/riderprofiles/RiderStatsSender.swift `fields`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/riderprofiles/RiderStatsSender.kt `FIELDS`
 * @parity /modules/vescape-core/ios/riderprofiles/RiderProfileApi.swift `stats`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/riderprofiles/RiderProfileApi.kt `stats`
 */
export interface RiderStats {
  distanceM: number | null
  rideCount: number
  rideTimeMs: number
  topSpeedKmh: number
  avgSpeedKmh: number
  longestRideM: number | null
  batteryUsedWh: number | null
  batteryRegenWh: number | null
}

/**
 * @parity /modules/vescape-core/ios/riderprofiles/RiderProfileApi.swift `detail`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/riderprofiles/RiderProfileApi.kt `detail`
 */
export interface RiderMonthStats extends RiderStats {
  month: string
}

/**
 * @parity /modules/vescape-core/ios/riderprofiles/RiderProfileApi.swift `detail`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/riderprofiles/RiderProfileApi.kt `detail`
 */
export interface RiderDetail extends RiderProfile {
  stats: { total: RiderStats | null; months: RiderMonthStats[] }
}

/**
 * @parity /modules/vescape-core/ios/riderprofiles/RiderProfileApi.swift `RiderProfileApiError`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/riderprofiles/RiderProfileApi.kt `RiderProfileApiException`
 */
export type RiderProfileErrorCode =
  | 'RIDER_PROFILE_SIGN_IN_REQUIRED'
  | 'RIDER_PROFILE_NICK_TAKEN'
  | 'RIDER_PROFILE_REFUSED'
  | 'RIDER_PROFILE_UNREACHABLE'

/**
 * @parity /modules/vescape-core/ios/riderprofiles/RiderProfileApi.swift `friends`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/riderprofiles/RiderProfileApi.kt `friends`
 */
export interface Friend extends RiderProfile {
  ridingNow: boolean
  lastOnlineAt: string | null
}

export interface FriendRequest extends RiderProfile {
  requestedAt: string
}

export interface Friends {
  friends: Friend[]
  incoming: FriendRequest[]
  outgoing: FriendRequest[]
}

export type FriendRequestStatus = 'requested' | 'friends'

export interface PublicTrackPoint {
  at: number
  lat: number
  lng: number
}

export interface RodeWithRider extends RiderProfile {
  startedAt: string
  endedAt: string
  track: PublicTrackPoint[]
}

/**
 * @parity /modules/vescape-core/ios/riderprofiles/RiderProfileApi.swift `rodeWith`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/riderprofiles/RiderProfileApi.kt `rodeWith`
 */
export interface RodeWithCrewRide {
  startedAt: string
  endedAt: string
  riders: RodeWithRider[]
}

export interface FriendRide {
  startedAt: string
  endedAt: string
}

/**
 * @parity /modules/vescape-core/ios/riderprofiles/RiderProfileApi.swift `friendRides`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/riderprofiles/RiderProfileApi.kt `friendRides`
 */
export interface FriendRidesPage {
  rides: FriendRide[]
  nextBefore: string | null
}

export interface TelemetryEvent {
  generation?: number
  remoteTilt?: RemoteTiltState | null
  location?: LocationEvent | null
  metricExclusions?: Record<string, boolean>
  pitch: number
  roll: number
  balancePitch: number
  balanceCurrent: number
  speed: number
  batteryVoltage: number
  batteryPercent: number | null
  motorCurrent: number
  batteryCurrent: number
  erpm: number
  dutyCycle: number
  state: number
  stateName: string
  switchState: number
  adc1: number
  adc2: number
  odometer: number | null
  totalOdometer?: number | null
  tempMosfet: number | null
  tempMotor: number | null
  avgLatency: number | null
  pullRateHz: number | null
  lastPacketAt: number
  firedAlerts?: FiredAlert[]
  /**
   * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/TelemetryPipeline.kt `ProcessedTelemetry`
   * @parity /modules/vescape-core/ios/telemetry/LiveSeriesEmitter.swift `LivePeaks`
   */
  speedPeak?: number | null
  dutyPeak?: number | null
}

export interface BmsEvent {
  capturedAt: number
  voltageTotal: number
  vCharge: number
  current: number
  currentIc: number
  ampHours: number
  wattHours: number
  soc: number | null
  soh: number | null
  cellVoltages: number[]
  balancing: boolean[]
  temps: number[]
  tempIc: number | null
  tempHum: number | null
  hum: number | null
  tempMaxCell: number | null
  canId: number | null
}

export interface BmsSeriesUpdate {
  mode: 'snapshot' | 'append'
  generation: number
  windowMs: number
  frames: BmsSeriesFrame[]
}

export type BoardPhase = SessionStatus
/**
 * @parity /modules/vescape-core/ios/location/GpsPhase.swift
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/GpsPhase.kt
 */
export type GpsPhase = 'idle' | 'starting' | 'active' | 'error'
/**
 * @parity /modules/vescape-core/ios/location/GpsPowerMode.swift `GpsPowerMode`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/GpsPowerMode.kt `GpsPowerMode`
 */
export type GpsPowerMode = 'off' | 'map' | 'ride'
export type ScanPhase = ScanStatus
/**
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/remote/RemoteTiltController.kt `RemoteTiltPhase`
 * @parity /modules/vescape-core/core/swift/remote/RemoteTiltController.swift `RemoteTiltPhase`
 */
export type RemoteTiltPhase = 'idle' | 'holding' | 'decaying' | 'locked'

/**
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/remote/RemoteInputArbiter.kt `RemoteInputOwner`
 * @parity /modules/vescape-core/core/swift/remote/RemoteInputArbiter.swift `RemoteInputOwner`
 */
export type RemoteTiltOwner = 'none' | 'manual' | 'sensor' | 'move'

export interface RemoteTiltDecay {
  elapsedMs: number
  totalMs: number
}

export interface RemoteTiltState {
  value: number
  phase: Exclude<RemoteTiltPhase, 'idle'>
  owner?: RemoteTiltOwner
  decay?: RemoteTiltDecay
}

/**
 * @parity /modules/vescape-core/core/swift/power/BoardPowerOffCoordinator.swift `BoardPowerOffOutcome`
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/power/BoardPowerOffCoordinator.kt `BoardPowerOffOutcome`
 */
export type BoardPowerOffOutcome =
  | 'powered-off'
  | 'did-not-power-off'
  | 'not-connected'
  | 'not-supported'
  | 'not-idle'
  | 'not-trusted'
  | 'busy'
  | 'send-failed'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/LiveStateMapper.kt `buildLiveState`
 * @parity /modules/vescape-core/ios/LiveStateMapper.swift `buildLiveState`
 */
export interface LiveStateEvent {
  board: {
    phase: BoardPhase
    selectedBoardId: string | null
    connectedBoardId: string | null
    bleId: string | null
    name: string | null
    connectionSeq: number
    lastTelemetryAt: number | null
    recentTelemetry: TelemetryEvent[]
    error: string | null
    autoConnect: boolean
    linkIntegrity: LinkIntegrity
    powerOffSupported?: boolean
    remoteTilt: RemoteTiltState | null
  }
  gps: {
    phase: GpsPhase
    mode: GpsPowerMode
    trailGeneration?: number
    latestFix: LocationEvent | null
    latestApproximateFix?: LocationEvent | null
    latestPreciseFix?: LocationEvent | null
    recentLocations: LocationEvent[]
    error: string | null
  }
  scan: {
    phase: ScanPhase
    devices: DeviceFoundEvent[]
    error: string | null
  }
  reach: BoardsInReach
  recording: {
    enabled: boolean
    paused: boolean
    activeBoardId: string | null
    startedAt: number | null
    /**
     * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/recording/RecordingStorageFailure.kt
     * @parity /modules/vescape-core/ios/recording/RecordingStorageFailure.swift
     */
    failure?: RecordingFailureState | null
  }
}

/**
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardReach.kt `BoardsInReach`
 * @parity /modules/vescape-core/core/swift/connection/BoardReach.swift `BoardsInReach`
 */
export interface BoardsInReach {
  boardIds: string[]
  switchBoardId: string | null
}

export interface RecordingFailureState {
  kind: 'write_failed' | 'storage_unavailable' | 'full_disk'
  storageUnavailable: boolean
}

export interface TelemetryHistoryOptions {
  fromMs?: number
  toMs?: number
  boardId?: string
  limit?: number
  cursorBeforeMs?: number
}

export interface DiagnosticEventOptions {
  fromMs?: number
  toMs?: number
  boardId?: string
  limit?: number
}

export interface TelemetryDeleteRangeOptions {
  fromMs: number
  toMs: number
  boardId?: string | null
}

export interface TelemetryMinuteBucket {
  id: string
  startAtMs: number
  endAtMs: number
  bucketStartMs: number
  boardId: string | null
  boardName: string
  sampleCount: number
  gpsPointCount: number
  preciseGpsPointCount: number
  maxAbsSpeedKmh: number
  maxGpsSpeedKmh: number | null
  avgSpeedKmh: number
  avgSpeedSampleCount: number
  minBatteryVoltage: number | null
  maxMotorCurrent: number
  maxBatteryCurrent: number
  maxDuty: number
  distanceDeltaM: number | null
  gpsDistanceM: number | null
  maxTempMosfet: number | null
  maxTempMotor: number | null
  batteryUsedWh: number
  batteryRegenWh: number
  firstLatitude: number | null
  firstLongitude: number | null
  firstMovingAtMs: number | null
  lastMovingAtMs: number | null
  boundaryBefore:
    | 'none'
    | 'connected'
    | 'disconnected'
    | 'connection_lost'
    | 'error'
    | 'gap'
    | 'app_stop'
    | 'recording_stop'
  boundaryMessage?: string | null
  gapBeforeMs?: number | null
}

export interface TelemetrySample {
  id: number
  capturedAtMs: number
  boardId: string | null
  boardName: string
  speedKmh: number
  batteryVoltage: number
  batteryPercent: number | null
  motorCurrent: number
  batteryCurrent: number
  dutyCycle: number
  pitch: number
  roll: number
  balancePitch: number
  balanceCurrent: number
  erpm: number
  state: number
  switchState: number
  adc1: number
  adc2: number
  odometer: number | null
  tempMosfet: number | null
  tempMotor: number | null
}

/**
 * @parity /modules/vescape-core/ios/telemetry/RideTrackProjection.swift `rideTrackGpsMaps`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/HistoryGpsProjection.kt `toSampleMap`
 */
export interface HistoryGpsSample {
  id: number
  capturedAtMs: number
  boardId: string | null
  boardName: string
  latitude: number
  longitude: number
  speedMps: number | null
  bearingDeg: number | null
  accuracyM: number | null
  altitudeM: number | null
  timestamp: number
  distanceFromPreviousM: number | null
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/DatabaseEntities.kt `RECORDING_STOP_MARKER`
 * @parity /modules/vescape-core/ios/telemetry/RideHistoryRepository.swift `recordingStopMarker`
 */
export interface HistoryMarker {
  id: number
  occurredAtMs: number
  type:
    | 'connected'
    | 'disconnected'
    | 'connection_lost'
    | 'error'
    | 'gap'
    | 'app_stop'
    | 'recording_stop'
    | 'auto_pause'
  boardId: string | null
  message: string | null
  gapMs: number | null
}

export interface MetricExclusion {
  id: number
  boardId: string
  reason: string
  startMs: number
  endMs: number
  sampleCount: number
  metrics: Record<string, boolean>
}

export interface HistoryRange {
  boardSamples: TelemetrySample[]
  chartSamples: TelemetrySample[]
  gpsSamples: HistoryGpsSample[]
  markers: HistoryMarker[]
  exclusions: MetricExclusion[]
}

/**
 * @parity /modules/vescape-core/ios/telemetry/TelemetryRepository.swift `SAMPLE_COLUMN_COUNT`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/TelemetryRepository.kt `SAMPLE_COLUMN_COUNT`
 */
const SAMPLE_COLUMN_COUNT = 21

/**
 * @parity /modules/vescape-core/ios/telemetry/TelemetryRangePayload.swift `getRange`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/TelemetryRepository.kt `getRange`
 */
interface NativeHistoryRange {
  boardColumns: ArrayBuffer
  boardCount: number
  boardIds: (string | null)[]
  boardNames: string[]
  chartColumns?: ArrayBuffer
  chartCount?: number
  gpsSamples: HistoryGpsSample[]
  markers: HistoryMarker[]
  exclusions: MetricExclusion[]
}

const nullableLane = (value: number): number | null => (Number.isNaN(value) ? null : value)

/**
 * @parity /modules/vescape-core/ios/telemetry/TelemetryRepository.swift
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/TelemetryRepository.kt
 */
function decodeBoardSamples(
  range: NativeHistoryRange,
  columns: ArrayBuffer = range.boardColumns,
  count: number = range.boardCount,
): TelemetrySample[] {
  const { boardIds, boardNames } = range
  if (!count || !columns) return []
  const lanes = new Float64Array(columns)
  const samples = new Array<TelemetrySample>(count)
  for (let i = 0; i < count; i++) {
    const o = i * SAMPLE_COLUMN_COUNT
    const boardIndex = lanes[o + 2]
    samples[i] = {
      id: lanes[o],
      capturedAtMs: lanes[o + 1],
      boardId: boardIds[boardIndex] ?? null,
      boardName: boardNames[boardIndex],
      speedKmh: lanes[o + 3],
      batteryVoltage: lanes[o + 4],
      batteryPercent: nullableLane(lanes[o + 5]),
      motorCurrent: lanes[o + 6],
      batteryCurrent: lanes[o + 7],
      dutyCycle: lanes[o + 8],
      pitch: lanes[o + 9],
      roll: lanes[o + 10],
      balancePitch: lanes[o + 11],
      balanceCurrent: lanes[o + 12],
      erpm: lanes[o + 13],
      state: lanes[o + 14],
      switchState: lanes[o + 15],
      adc1: lanes[o + 16],
      adc2: lanes[o + 17],
      odometer: nullableLane(lanes[o + 18]),
      tempMosfet: nullableLane(lanes[o + 19]),
      tempMotor: nullableLane(lanes[o + 20]),
    }
  }
  return samples
}

interface NativeBmsSeriesEvent {
  mode: 'snapshot' | 'append'
  generation: number
  windowMs: number
  cellCount: number
  count: number
  columns: ArrayBuffer | Uint8Array
}

export interface TelemetrySummary {
  sampleCount: number
  gpsPointCount: number
  firstAtMs: number | null
  lastAtMs: number | null
  droppedPendingSamples: number
}

/**
 * @parity /modules/vescape-core/ios/telemetry/FavoriteStore.swift `Favorite`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/DatabaseEntities.kt `FavoriteEntity`
 */
export interface Favorite {
  id: string
  boardId: string | null
  boardName: string | null
  name: string | null
  startMs: number
  endMs: number
  createdAtMs: number
  updatedAtMs: number
  sampleCount: number
  gpsPointCount: number
  distanceM: number | null
  movingDurationMs: number
  avgSpeedKmh: number
  maxSpeedKmh: number
  batteryUsedWh: number
  routePoints: RideRoutePoint[]
  weather: RideWeather | null
}

/**
 * @parity /modules/vescape-core/ios/telemetry/TelemetryRepository.swift `createFavorite`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/TelemetryRepository.kt `createFavorite`
 */
export interface CreateFavoriteOptions {
  startMs: number
  endMs: number
  boardId?: string
  name?: string
}

/**
 * @parity /modules/vescape-core/ios/telemetry/TelemetryRepository.swift `updateFavorite`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/TelemetryRepository.kt `updateFavorite`
 */
export interface UpdateFavoriteOptions {
  startMs: number
  endMs: number
  boardId?: string
  name: string | null
}

/**
 * @parity /modules/vescape-core/ios/telemetry/FavoriteMediaStore.swift `FavoriteMedia`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/DatabaseEntities.kt `FavoriteMediaEntity`
 */
export interface FavoriteMedia {
  id: string
  favoriteId: string
  capturedAtMs: number | null
  mimeType: string
  mediaKind: 'photo' | 'video'
  byteCount: number
  contentHash: string
  createdAtMs: number
  uri: string
  filename: string
}

export interface ImportFavoriteMediaOptions {
  favoriteId: string
  uri: string
  capturedAtMs?: number
  mimeType: string
  mediaKind: 'photo' | 'video'
}

/**
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/RefloatConfigModels.kt `RefloatConfigErrorCode`
 * @parity /modules/vescape-core/core/swift/config/RefloatConfigErrorCode.swift
 */
export type RefloatConfigErrorCode =
  | 'BOARD_NOT_CONNECTED'
  | 'LINK_NOT_TRUSTED'
  | 'CAN_ID_UNAVAILABLE'
  | 'GATT_NOT_WRITABLE'
  | 'CONFIG_REQUEST_IN_FLIGHT'
  | 'CONFIG_SCHEMA_TIMEOUT'
  | 'CONFIG_READ_TIMEOUT'
  | 'CONFIG_READ_FAILED'
  | 'CONFIG_WRITE_TIMEOUT'
  | 'CONFIG_WRITE_FAILED'
  | 'CONFIG_VERIFY_FAILED'
  | 'UNEXPECTED_CONFIG_RESPONSE'
  | 'UNSUPPORTED_SCHEMA'
  | 'CONFIG_SCHEMA_MISMATCH'
  | 'CONFIG_DECODE_FAILED'
  | 'CONFIG_ENCODE_FAILED'
  | 'CONFIG_VALUE_INVALID'
  | 'BOARD_NOT_IDLE'
  | 'PROFILE_NOT_FOUND'
  | 'PROFILE_BOARD_MISMATCH'
  | 'REVISION_NOT_FOUND'
  | 'SCHEMA_NOT_FOUND'
  | 'INVALID_CONFIG_XML'
  | 'UNSUPPORTED_PLATFORM'

export type TuneProfileFieldValue = number | boolean | string | null

export interface TuneProfile {
  id: string
  boardId: string
  refloatBaseVersion: string
  name: string
  icon: string
  color: string
  fields: Record<string, TuneProfileFieldValue>
  createdAt: number
  updatedAt: number
}

/**
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigChangeNotice.kt `BoardConfigRevisionSource`
 * @parity /modules/vescape-core/core/swift/config/BoardConfigChangeNotice.swift `BoardConfigRevisionSource`
 */
export type BoardConfigRevisionSource = 'app' | 'external' | 'revert' | 'import'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ConfigPersistence.kt `BoardConfigRevision`
 * @parity /modules/vescape-core/ios/config/BoardConfigStore.swift `BoardConfigRevision`
 */
export interface BoardConfigRevision {
  id: number
  boardId: string
  refloatVersion: string
  schemaHash: string
  packageSignature: number
  source: BoardConfigRevisionSource
  changes: BoardConfigChangeDiff[]
  tuneProfileId: string | null
  createdAtMs: number
}

/**
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigRevertPlanner.kt `BoardConfigRevertSkippedField`
 * @parity /modules/vescape-core/core/swift/config/BoardConfigRevertPlanner.swift `BoardConfigRevertSkippedField`
 */
export interface BoardConfigRevertSkippedField {
  fieldId: string
  label: string
  reason: string
}

/**
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigRevertPlanner.kt `BoardConfigRevertPlan`
 * @parity /modules/vescape-core/core/swift/config/BoardConfigRevertPlanner.swift `BoardConfigRevertPlan`
 */
export interface BoardConfigRevertPlan {
  boardId: string
  targetRevisionId: number
  targetCreatedAtMs: number
  targetRefloatVersion: string
  targetSchemaHash: string
  currentSchemaHash: string
  sameSchema: boolean
  changes: Record<string, number | boolean>
  skippedFields: BoardConfigRevertSkippedField[]
}

/**
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigXmlCodec.kt `BoardConfigXmlImportPlan`
 * @parity /modules/vescape-core/core/swift/config/BoardConfigXmlCodec.swift `BoardConfigXmlImportPlan`
 */
export interface BoardConfigXmlImportPlan {
  boardId: string
  configVersion: number | null
  currentSchemaHash: string
  changes: Record<string, number | boolean>
  skippedFields: BoardConfigRevertSkippedField[]
}

export interface ProfileStats {
  distanceM: number | null
  rideCount: number
  rideTimeMs: number
  topSpeedKmh: number
  avgSpeedKmh: number
  longestRideM: number | null
  batteryUsedWh: number | null
  batteryRegenWh: number | null
  topSpeedRideId: string | null
  longestRideId: string | null
}

export interface ProfileStatsMonth {
  year: number
  month: number
}

export interface RideDay extends ProfileStatsMonth {
  day: number
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ProfileStatsRepository.kt `readProfileStatsSnapshot`
 * @parity /modules/vescape-core/ios/telemetry/ProfileStatsRepository.swift `profileStatsSnapshot`
 */
export interface ProfileStatsSnapshot {
  total: ProfileStats
  monthly: ProfileStats
  months: ProfileStatsMonth[]
  selectedMonth: ProfileStatsMonth
  monthStats?: (ProfileStatsMonth & { stats: ProfileStats })[]
}

type ProfileStatsSnapshotOptions = Partial<ProfileStatsMonth> & { includeMonthStats?: boolean }

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideHistoryRepository.kt `RideRoutePoint`
 * @parity /modules/vescape-core/ios/telemetry/RideHistoryRepository.swift `RideRoutePoint`
 */
export interface RideRoutePoint {
  latitude: number
  longitude: number
  breakBefore?: boolean
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideHistoryRepository.kt `rideSessionMap`
 * @parity /modules/vescape-core/ios/telemetry/RideHistoryRepository.swift `rideSessionMap`
 */
export interface RideHistorySession {
  id: string
  boardId: string | null
  boardName: string
  startAtMs: number
  endAtMs: number
  movingStartAtMs: number | null
  movingEndAtMs: number | null
  blockIds: string[]
  blockCount: number
  sampleCount: number
  gpsPointCount: number
  preciseGpsPointCount: number
  distanceM: number | null
  maxSpeedKmh: number
  avgSpeedKmh: number
  maxTempMosfet: number | null
  maxTempMotor: number | null
  maxDuty: number
  batteryUsedWh: number
  batteryRegenWh: number
  firstLatitude: number | null
  firstLongitude: number | null
  centerLatitude: number | null
  centerLongitude: number | null
  minLatitude: number | null
  maxLatitude: number | null
  minLongitude: number | null
  maxLongitude: number | null
  boundaryBefore: TelemetryMinuteBucket['boundaryBefore']
  routePoints: RideRoutePoint[]
  weather: RideWeather | null
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/WeatherObservations.kt `RideWeather`
 * @parity /modules/vescape-core/ios/telemetry/WeatherObservations.swift `RideWeather`
 */
export interface RideWeather {
  icon: WeatherIconSlug
  minTemperatureC: number
  maxTemperatureC: number
  maxGustKmh: number | null
  rainMinutes: number
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideHistoryRepository.kt `RideWeatherCondition`
 * @parity /modules/vescape-core/ios/telemetry/RideHistoryRepository.swift `RideWeatherCondition`
 */
export type RideWeatherCondition =
  'clear' | 'cloudy' | 'rain' | 'snow' | 'storm' | 'cold' | 'hot' | 'windy' | 'night'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideHistoryRepository.kt `RideHistoryFilter`
 * @parity /modules/vescape-core/ios/telemetry/RideHistoryRepository.swift `RideHistoryFilter`
 */
export interface RideHistoryFilter {
  fromMs?: number
  toMs?: number
  boardIds?: string[]
  weather?: RideWeatherCondition[]
}

export interface RideHistoryPageOptions extends RideHistoryFilter {
  limit?: number
  cursorBeforeMs?: number
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideHistoryRepositoryAndroid.kt `getPage`
 * @parity /modules/vescape-core/ios/telemetry/RideHistoryRepository.swift `getPage`
 */
export interface RideHistoryPage {
  sessions: RideHistorySession[]
  hasMore: boolean
  nextCursorBeforeMs: number | null
}

export interface LegalPolicyReference {
  jurisdictionCode: string
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/weather/WeatherAlerts.kt `WEATHER_ALERT_LEVEL_SETTINGS`
 * @parity /modules/vescape-core/ios/weather/WeatherAlerts.swift `weatherAlertLevelSettings`
 */
export type WeatherAlertLevelSetting = 'off' | WeatherAlertLevel

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/PersistenceDefaults.kt `validDistanceUnit`
 * @parity /modules/vescape-core/ios/telemetry/PersistenceDefaults.swift `validDistanceUnit`
 */
export type DistanceUnit = 'km' | 'mi'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/PersistenceDefaults.kt `validTemperatureUnit`
 * @parity /modules/vescape-core/ios/telemetry/PersistenceDefaults.swift `validTemperatureUnit`
 */
export type TemperatureUnit = 'celsius' | 'fahrenheit'
/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/PersistenceDefaults.kt `validTimeFormat`
 * @parity /modules/vescape-core/ios/telemetry/PersistenceDefaults.swift `validTimeFormat`
 */
export type TimeFormat = '24h' | '12h'
/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/PersistenceDefaults.kt `validDateFormat`
 * @parity /modules/vescape-core/ios/telemetry/PersistenceDefaults.swift `validDateFormat`
 */
export type DateFormat = 'dmy' | 'mdy' | 'dmy-slash' | 'mdy-slash' | 'dmy-dot' | 'ymd'
export type WeatherAlertLevel = 'sensitive' | 'normal' | 'extreme'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/DatabaseEntities.kt `LastGpsLocation`
 * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `updateLastGpsLocation`
 */
export interface LastGpsLocation {
  latitude: number
  longitude: number
  timestamp: number
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/DatabaseEntities.kt `AppSettings`
 * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `defaultSettings`
 */
export interface AppSettings {
  liveHistoryLimit: number
  autoConnect: boolean
  autoRecording: boolean
  selectedBoardId: string | null
  lastGpsLocation: LastGpsLocation | null
  directionPointLatitude: number | null
  directionPointLongitude: number | null
  movingSpeedThresholdKmh: number
  rideSplitGapMinutes: number
  distanceUnit: DistanceUnit
  temperatureUnit: TemperatureUnit
  timeFormat: TimeFormat
  dateFormat: DateFormat
  themeMode: 'system' | 'light' | 'dark' | 'sun'
  mapStyleKey: 'onedark' | 'outdoors' | 'satellite' | 'mapy'
  satelliteOverlayEnabled: boolean
  satelliteImageryOpacity: number
  satelliteMapImageryOpacity: number
  satelliteImagerySaturation: number
  hideTelemetryMapDetails: boolean
  showHistoryMapMarkers: boolean
  showPlacesOnMap: boolean
  navigationRerouteDistanceMeters: number
  mapOrientationMode: 'northUp' | 'gpsHeading' | 'phoneHeading' | 'freeRotate'
  historyMetricGradientsEnabled: boolean
  historyMetricHotRanges: Partial<
    Record<
      | 'speed'
      | 'duty'
      | 'battery'
      | 'tempMotor'
      | 'tempController'
      | 'motorCurrent'
      | 'batteryCurrent',
      { start: number; end: number }
    >
  >
  socEstimateWindowSeconds: number
  boardMoveStrengthPercent: number
  connectionSoundsEnabled: boolean
  /** @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/EffectsPacks.kt */
  /** @parity /modules/vescape-core/ios/alerts/EffectsPacks.swift */
  soundPack: string
  /** @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/DatabaseEntities.kt `AppSettings` */
  /** @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `defaultSettings` */
  audioSource: 'alarm' | 'media'
  /** @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/DatabaseEntities.kt `AppSettings` */
  /** @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `defaultSettings` */
  voice: 'matching' | 'nova' | 'radio' | 'nicole'
  /** @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/VoicePacks.kt `VOICE_LEVELS` */
  /** @parity /modules/vescape-core/ios/alerts/VoicePacks.swift `voiceLevels` */
  voiceLevel: 'off' | 'minimal' | 'standard' | 'full'
  /** @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/DatabaseEntities.kt `AppSettings` */
  /** @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `defaultSettings` */
  speedScaledVolumeEnabled: boolean
  speedScaledVolumeMinPercent: number
  speedScaledVolumeMinSpeedKmh: number
  speedScaledVolumeMaxSpeedKmh: number
  weatherRainAlertLevel: WeatherAlertLevelSetting
  weatherWindAlertLevel: WeatherAlertLevelSetting
  companionPresenceEnabled: boolean
  boardWarningsEnabled: boolean
  vescFaultCollectionEnabled: boolean
  companionPresenceCooldownMinutes: number
  autoCloseEnabled: boolean
  autoCloseDelayMinutes: number
  syncRidesBannerDismissed: boolean
  telemetryPollRateHz: number
  /**
   * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `wearPushRateHz`
   * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/AppDataRepository.kt `validWearPushRateHz`
   */
  wearPushRateHz: number
  /**
   * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchMirrorLauncher.kt
   */
  wearAutoLaunchOnConnect: boolean
  /**
   * @parity /modules/vescape-core/ios/watch/WatchSettings.swift `WatchSettings`
   * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchSettings.kt
   */
  wearNavArrowEnabled: boolean
  /**
   * @parity /modules/vescape-core/ios/watch/WatchSettings.swift
   * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchSettings.kt
   */
  wearTelemetryTrailEnabled: boolean
  /**
   * @parity /modules/vescape-core/ios/watch/WatchSettings.swift
   * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchSettings.kt
   */
  wearTelemetryGroupEnabled: boolean
  /**
   * @parity /modules/vescape-core/ios/watch/WatchSettings.swift
   * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchSettings.kt
   */
  wearTelemetryRouteEnabled: boolean
  /**
   * @parity /modules/vescape-core/ios/watch/WatchSettings.swift
   * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchSettings.kt
   */
  wearStreetMapEnabled: boolean
  /**
   * @parity /modules/vescape-core/ios/watch/WatchMapTile.swift `WatchMapGauges`
   * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchMapTile.kt `WatchMapGauges`
   */
  wearMapGaugesPercent: number
  /**
   * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchSettings.kt
   * @parity /modules/vescape-core/ios/watch/WatchSettings.swift
   */
  wearTiltRatePercent: number
  legalPolicy: LegalPolicyReference | null
  dismissedCommunityMessageIds: string[]
}

export interface CompanionPresenceBoard {
  boardId: string
  name: string
  bleId: string
}

export interface DiagnosticStatus {
  captureCount: number
  lastEventName: string | null
  lastCaptureAt: number | null
}

export interface LocalDiagnosticEvent {
  id: number
  occurredAtMs: number
  eventName: string
  operation: string | null
  phase: string | null
  boardId: string | null
  message: string | null
  propertiesJson: string
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MaintenanceRunner.kt `MaintenanceJobState`
 * @parity /modules/vescape-core/ios/telemetry/MaintenanceRunner.swift `MaintenanceJobState`
 */
export interface MaintenanceJobState {
  id: string
  status: 'pending' | 'running' | 'done' | 'waitingForNetwork' | 'failed'
  done: number
  total: number
  lastRunAtMs: number | null
  lastDurationMs: number | null
  lastError: string | null
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MaintenanceRunner.kt `buildSnapshot`
 * @parity /modules/vescape-core/ios/telemetry/MaintenanceRunner.swift `buildSnapshot`
 */
export interface MaintenanceState {
  running: boolean
  historyRevision: number
  jobs: MaintenanceJobState[]
}

export interface DiagnosticStorageBucket {
  fileCount: number
  bytes: number
}

/**
 * @parity /modules/vescape-core/ios/diagnostics/DiagnosticStats.swift
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/diagnostics/DiagnosticStats.kt
 */
export interface DiagnosticStats {
  database: {
    tableRowCounts: Record<string, number>
    dbBytes: number
    walBytes: number
    shmBytes: number
    freelistBytes: number
    schemaVersion: number
  }
  storage: {
    debugRecordings: DiagnosticStorageBucket
    media: DiagnosticStorageBucket
    exports: DiagnosticStorageBucket
    soundPacks: DiagnosticStorageBucket
    appFiles: DiagnosticStorageBucket
    cache: DiagnosticStorageBucket
    freeDiskBytes: number
  }
  runtime: {
    deviceModel: string
    totalRamBytes: number
    appMemoryBytes: number
    isIgnoringBatteryOptimizations: boolean | null
  }
}

export interface DatabaseBackupResult {
  uri: string
  name: string
  sizeBytes: number
}

export interface DebugRecording {
  name: string
  createdAt: number
  sizeBytes: number
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/replay/ReplayRecordings.kt `listBundled`
 * @parity /modules/vescape-core/ios/replay/ReplayRecordings.swift `listBundled`
 */
export interface DebugFixture {
  name: string
  sizeBytes: number
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `startDebugReplay`
 * @parity /modules/vescape-core/ios/VescapeCoreModule.swift `startDebugReplay`
 */
export interface DebugReplayOptions {
  warmupMs?: number
  loop?: boolean
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/virtualboard/VirtualBoardLink.kt `VirtualHubSettings`
 * @parity /modules/vescape-core/ios/virtualboard/VirtualBoardLink.swift `VirtualHubSettings`
 */
export interface VirtualHubSettings {
  available: boolean
  url: string | null
  defaultUrl: string | null
  overrideUrl: string | null
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/replay/SimulatedBoard.kt `ReplayPlaybackState`
 * @parity /modules/vescape-core/ios/replay/SimulatedBoard.swift `ReplayPlaybackState`
 */
export interface DebugReplayState {
  recording: string
  positionMs: number
  durationMs: number
  paused: boolean
  loop: boolean
  linked: boolean
}

export interface LiveSeriesEvent {
  metrics: Record<string, number[]>
  generation: number
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/LiveSeriesEmitter.kt `emitFocusedSeries`
 * @parity /modules/vescape-core/ios/telemetry/LiveSeriesEmitter.swift `emitFocusedSeries`
 */
export interface FocusedSeriesEvent {
  metric: string
  series: number[]
  exclusions: Record<string, number[]>
  windowMs: number
  spanMs: number
  sampleRateHz: number
  generation: number
}

export interface RiderPresence {
  lat: number
  lng: number
  heading?: number | null
  speed?: number | null
  soc?: number | null
  motorTemp?: number | null
  ctrlTemp?: number | null
  phoneBattery?: number | null
  boardName?: string | null
  target?: { lat: number; lng: number } | null
}

export interface TrailPoint {
  lat: number
  lng: number
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/RiderSignal.kt `RiderSignalKind`
 * @parity /modules/vescape-core/ios/ridetogether/RiderSignal.swift `RiderSignalKind`
 */
export const RIDER_SIGNAL_KINDS = [
  'down',
  'minor',
  'serious',
  'battery',
  'tire',
  'overheat',
  'board',
  'wait',
  'break',
] as const

export type RiderSignalKind = (typeof RIDER_SIGNAL_KINDS)[number]

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/RiderSignal.kt `RideHazardKind`
 * @parity /modules/vescape-core/ios/ridetogether/RiderSignal.swift `RideHazardKind`
 */
export const RIDE_HAZARD_KINDS = ['water', 'terrain', 'obstacle', 'police'] as const

export type RideHazardKind = (typeof RIDE_HAZARD_KINDS)[number]

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/RiderSignal.kt `RiderPin`
 * @parity /modules/vescape-core/ios/ridetogether/RiderSignal.swift `RiderPin`
 */
export interface RideTogetherPin {
  kind: string
  lat: number
  lng: number
  startedAt: number
  expiresAt: number
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/RideTogetherObserver.kt `riderView`
 * @parity /modules/vescape-core/ios/ridetogether/RideTogetherObserver.swift `riderView`
 */
export interface RideTogetherRider {
  id: string
  name: string
  presence: RiderPresence | null
  trail?: TrailPoint[] | null
  stale: boolean
  away: boolean
  lastSeen: number
  signal?: RideTogetherPin | null
  hazard?: RideTogetherPin | null
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/RideTogetherObserver.kt `emitConnection`
 * @parity /modules/vescape-core/ios/ridetogether/RideTogetherObserver.swift `emitConnection`
 */
export type RideTogetherConnectionState =
  'idle' | 'connecting' | 'connected' | 'disconnected' | 'blocked'

export interface RideTogetherConnectionEvent {
  state: RideTogetherConnectionState
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/RideTogetherObserver.kt `refreshSignalAvailability`
 * @parity /modules/vescape-core/ios/ridetogether/RideTogetherObserver.swift `refreshSignalAvailability`
 */
export interface RideTogetherSignalAvailability {
  supported: boolean
  hazardsSupported: boolean
  insidePrivacyZone: boolean
  hasRecentFix: boolean
}

export interface RideTogetherErrorEvent {
  message: string
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/PublicRide.kt `PublicRideVisibility`
 * @parity /modules/vescape-core/ios/ridetogether/PublicRide.swift `PublicRideVisibility`
 */
export type PublicRideVisibility = 'everyone' | 'friends'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/PublicRide.kt `emitStatus`
 * @parity /modules/vescape-core/ios/ridetogether/PublicRide.swift `emitStatus`
 */
export interface PublicRideStatus {
  activation: 'off' | 'waiting' | 'phone' | 'board'
  until: number | null
  visibility: PublicRideVisibility
  live: boolean
  supported: boolean
  visibilitySupported: boolean
  reason: 'replaced' | 'end-time' | 'away-expired' | 'signed-out' | 'refused' | null
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/PublicRide.kt `publicRiderView`
 * @parity /modules/vescape-core/ios/ridetogether/PublicRide.swift `publicRiderView`
 */
export interface PublicRider {
  accountId: string
  nick: string
  presence: RiderPresence | null
  trail?: TrailPoint[] | null
  stale: boolean
  away: boolean
  lastSeen: number
}

export interface PublicRidersEvent {
  riders: PublicRider[]
  now: number | null
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/PublicRide.kt `recentRiderView`
 * @parity /modules/vescape-core/ios/ridetogether/PublicRide.swift `recentRiderView`
 */
export interface RecentRider {
  accountId: string
  nick: string
  nationality: string | null
  distanceKm: number
  lastSeenDay: string
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/PublicRide.kt `emitRecentRiders`
 * @parity /modules/vescape-core/ios/ridetogether/PublicRide.swift `emitRecentRiders`
 */
export interface RecentRidersEvent {
  riders: RecentRider[]
}

export interface PublicRiderPins {
  accountId: string
  nick: string
  signal: RideTogetherPin | null
  hazard: RideTogetherPin | null
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/PublicRide.kt `emitPins`
 * @parity /modules/vescape-core/ios/ridetogether/PublicRide.swift `emitPins`
 */
export interface PublicPinsEvent {
  pins: PublicRiderPins[]
  own: { signal: RideTogetherPin | null; hazard: RideTogetherPin | null }
  now: number
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/AppDataRepository.kt `AppDataScope`
 * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `AppDataScope`
 */
export interface AppDataChangedEvent {
  scope:
    | 'boards'
    | 'settings'
    | 'alerts'
    | 'tuneProfiles'
    | 'places'
    | 'accessories'
    | 'boardWarnings'
    | 'vescFaults'
    | 'boardConfigRevisions'
}

/**
 * @parity /modules/vescape-core/core/swift/warnings/BoardWarningKind.swift `BoardWarningSeverity`
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/warnings/BoardWarningKind.kt `BoardWarningSeverity`
 */
export type BoardWarningSeverity = 'warn' | 'critical'

/**
 * @parity /modules/vescape-core/core/swift/warnings/BoardWarningKind.swift `BoardWarningKind`
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/warnings/BoardWarningKind.kt `BoardWarningKind`
 */
export type BoardWarningKind =
  | 'cell-spread'
  | 'battery-config-mismatch'
  | 'footpad-disabled'
  | 'lv-pushback-low'
  | 'hv-pushback-high'
  | 'duty-pushback-high'

/**
 * @parity /modules/vescape-core/ios/warnings/BoardWarningStore.swift `BoardWarning`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/warnings/BoardWarningRegistry.kt `BoardWarning`
 */
export interface BoardWarning {
  boardId: string
  kind: string
  severity: BoardWarningSeverity
  firstDetectedAtMs: number
  lastDetectedAtMs: number
  payloadJson: string
}

/**
 * @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `sendBoardWarnings`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `onBoardWarnings`
 */
export interface BoardWarningsEvent {
  boardId: string
  warnings: BoardWarning[]
}

/**
 * @parity /modules/vescape-core/ios/faults/VescFaultCoordinator.swift `VescFaultOccurrence`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/faults/VescFaultCoordinator.kt `VescFaultOccurrence`
 */
export interface VescFaultOccurrence {
  id: string
  boardId: string
  code: number
  occurredAtMs: number
  lastObservedAtMs: number
  clearedAtMs: number | null
  dismissed: boolean
}

/**
 * @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `sendVescFaults`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `onVescFaults`
 */
export interface VescFaultsEvent {
  boardId: string
  faults: VescFaultOccurrence[]
}

/**
 * @parity /modules/vescape-core/ios/faults/VescFaultCaptureCoordinator.swift `VescFaultCaptureSample`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/faults/VescFaultCaptureCoordinator.kt `VescFaultCaptureSample`
 */
export interface VescFaultCaptureSample {
  capturedAtMs: number
  speed: number | null
  dutyCycle: number | null
  erpm: number | null
  batteryVoltage: number | null
  batteryCurrent: number | null
  motorCurrent: number | null
  tempMosfet: number | null
  tempMotor: number | null
  pitch: number | null
  roll: number | null
  balancePitch: number | null
  adc1: number | null
  adc2: number | null
  state: number | null
}

/**
 * @parity /modules/vescape-core/ios/faults/VescFaultCaptureCoordinator.swift `VescFaultCapture`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/faults/VescFaultCaptureCoordinator.kt `VescFaultCapture`
 */
export interface VescFaultCapture {
  occurrenceId: string
  boardId: string
  startedAtMs: number
  openedAtMs: number
  sampleCount: number
}

/**
 * @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `getVescFaultCapture`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `getVescFaultCapture`
 */
export interface VescFaultCaptureDetail extends VescFaultCapture {
  samples: VescFaultCaptureSample[]
}

/**
 * @parity /modules/vescape-core/core/swift/config/BoardConfigValues.swift `BoardConfigFreshness`
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigValues.kt `BoardConfigFreshness`
 */
export type BoardConfigFreshness = 'fresh' | 'last-known'

/**
 * @parity /modules/vescape-core/core/swift/config/BoardConfigValues.swift `BoardConfigValues`
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigValues.kt `BoardConfigValues`
 */
/**
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigFields.kt
 * @parity /modules/vescape-core/core/swift/config/BoardConfigFields.swift
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigNumberField.kt
 * @parity /modules/vescape-core/core/swift/config/BoardConfigNumberField.swift
 */
export type BoardConfigFieldId =
  | 'atr_amps_accel_ratio'
  | 'atr_amps_decel_ratio'
  | 'atr_angle_limit'
  | 'atr_filter'
  | 'atr_off_speed'
  | 'atr_on_speed'
  | 'atr_response_boost'
  | 'atr_speed_boost'
  | 'atr_strength_down'
  | 'atr_strength_up'
  | 'atr_threshold_down'
  | 'atr_threshold_up'
  | 'atr_transition_boost'
  | 'booster_current'
  | 'brake_current'
  | 'braketilt_lingering'
  | 'braketilt_strength'
  | 'brkbooster_current'
  | 'enable_quickstop'
  | 'fault_adc1'
  | 'fault_adc2'
  | 'fault_adc_half_erpm'
  | 'fault_darkride_enabled'
  | 'fault_delay_pitch'
  | 'fault_delay_roll'
  | 'fault_delay_switch_full'
  | 'fault_delay_switch_half'
  | 'fault_is_dual_switch'
  | 'fault_moving_fault_disabled'
  | 'fault_pitch'
  | 'fault_reversestop_enabled'
  | 'fault_roll'
  | 'is_dutybeep_enabled'
  | 'ki'
  | 'ki_limit'
  | 'kp'
  | 'kp2'
  | 'kp2_brake'
  | 'kp_brake'
  | 'mahony_kp'
  | 'mahony_kp_roll'
  | 'startup_click_current'
  | 'startup_dirtylandings_enabled'
  | 'startup_pitch_tolerance'
  | 'startup_pushstart_enabled'
  | 'startup_roll_tolerance'
  | 'startup_simplestart_enabled'
  | 'startup_speed'
  | 'tiltback_constant'
  | 'tiltback_constant_erpm'
  | 'tiltback_duty'
  | 'tiltback_duty_angle'
  | 'tiltback_duty_speed'
  | 'tiltback_hv'
  | 'tiltback_hv_angle'
  | 'tiltback_hv_speed'
  | 'tiltback_lv'
  | 'tiltback_lv_angle'
  | 'tiltback_lv_speed'
  | 'tiltback_return_speed'
  | 'tiltback_variable'
  | 'tiltback_variable_erpm'
  | 'tiltback_variable_max'
  | 'torquetilt_angle_limit'
  | 'torquetilt_off_speed'
  | 'torquetilt_on_speed'
  | 'torquetilt_start_current'
  | 'torquetilt_strength'
  | 'torquetilt_strength_regen'
  | 'turntilt_angle_limit'
  | 'turntilt_erpm_boost'
  | 'turntilt_erpm_boost_end'
  | 'turntilt_speed'
  | 'turntilt_start_angle'
  | 'turntilt_start_erpm'
  | 'turntilt_strength'
  | 'turntilt_yaw_aggregate'

/**
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigValues.kt `BoardConfigValues`
 * @parity /modules/vescape-core/core/swift/config/BoardConfigValues.swift `BoardConfigValues`
 */
export type BoardConfigFieldValues = {
  [K in BoardConfigFieldId]?: number | boolean
} & Record<string, number | boolean | undefined>

/**
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/RefloatConfigSchema.kt `RefloatConfigValueType`
 * @parity /modules/vescape-core/core/swift/config/RefloatConfigSchema.swift `RefloatConfigValueType`
 */
export type BoardConfigValueType =
  | 'float32'
  | 'float32_scaled'
  | 'float32_auto'
  | 'float16_scaled'
  | 'int32'
  | 'uint32'
  | 'int16'
  | 'uint16'
  | 'int8'
  | 'uint8'
  | 'bool'

/**
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/RefloatConfigSchema.kt `RefloatConfigSchemaField`
 * @parity /modules/vescape-core/core/swift/config/RefloatConfigSchema.swift `RefloatConfigSchemaField`
 */
export interface BoardConfigSchemaField {
  id: string
  type: BoardConfigValueType
  xmlType: number | null
  vTx: number | null
  label: string
  unit: string | null
  min: number | null
  max: number | null
  offset: number
  scale: number | null
  step: number | null
  editorDecimals: number | null
  editorScale: number | null
  editAsPercentage: boolean
  enumNames: string[]
  defaultValue: number | boolean | string | null
  transmittable: boolean
  showDisplay: boolean
  cDefine: string | null
  description: string | null
}

/**
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/RefloatConfigSchema.kt `RefloatConfigSchemaGroupItem`
 * @parity /modules/vescape-core/core/swift/config/RefloatConfigSchema.swift `RefloatConfigSchemaGroupItem`
 */
export type BoardConfigSchemaGroupItem =
  { kind: 'separator'; title: string } | { kind: 'field'; fieldId: string }

/**
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/RefloatConfigSchema.kt `RefloatConfigSchemaSubgroup`
 * @parity /modules/vescape-core/core/swift/config/RefloatConfigSchema.swift `RefloatConfigSchemaSubgroup`
 */
export interface BoardConfigSchemaSubgroup {
  name: string
  items: BoardConfigSchemaGroupItem[]
}

/**
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/RefloatConfigSchema.kt `RefloatConfigSchemaGroup`
 * @parity /modules/vescape-core/core/swift/config/RefloatConfigSchema.swift `RefloatConfigSchemaGroup`
 */
export interface BoardConfigSchemaGroup {
  name: string
  subgroups: BoardConfigSchemaSubgroup[]
}

/**
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/RefloatConfigSchema.kt `RefloatConfigSchema`
 * @parity /modules/vescape-core/core/swift/config/RefloatConfigSchema.swift `RefloatConfigSchema`
 */
export interface BoardConfigSchema {
  hash: string
  fields: BoardConfigSchemaField[]
  groups: BoardConfigSchemaGroup[]
}

export interface BoardConfigValues {
  boardId: string | null
  refloatBaseVersion: string | null
  capturedAtMs: number
  freshness: BoardConfigFreshness
  values: BoardConfigFieldValues
  schemaHash?: string | null
  schema?: BoardConfigSchema | null
}

/**
 * @parity /modules/vescape-core/ios/VescapeConfigModule.swift `getBoardConfigValues`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `getBoardConfigValues`
 */
export interface BoardConfigValuesEvent {
  values: BoardConfigValues | null
}

/**
 * @parity /modules/vescape-core/core/swift/config/MotorConfigValues.swift `MotorConfigValues`
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/MotorConfigValues.kt `MotorConfigValues`
 */
export interface MotorConfigValues {
  boardId: string | null
  signature: number
  firmware: string
  capturedAtMs: number
  freshness: BoardConfigFreshness
  values: Record<string, number>
}

/**
 * @parity /modules/vescape-core/ios/VescapeConfigModule.swift `getMotorConfigValues`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `getMotorConfigValues`
 */
export interface MotorConfigValuesEvent {
  values: MotorConfigValues | null
}

/**
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigChangeNotice.kt `BoardConfigChangeDiff`
 * @parity /modules/vescape-core/core/swift/config/BoardConfigChangeNotice.swift `BoardConfigChangeDiff`
 */
export interface BoardConfigChangeDiff {
  fieldId: string
  label: string
  unit: string | null
  oldValue: number | boolean | null
  newValue: number | boolean | null
}
export interface BoardConfigChangeNotice {
  boardId: string
  detectedAtMs: number
  diffs: BoardConfigChangeDiff[]
}
export interface BoardConfigChangeNoticeEvent {
  notice: BoardConfigChangeNotice | null
}

/**
 * @parity /modules/vescape-core/ios/appstatus/AppStatus.swift `AppVersionStatus`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/appstatus/AppStatus.kt `AppVersionStatus`
 */
export type AppVersionStatus = 'current' | 'update-warning' | 'online-blocked' | 'app-blocked'

/**
 * @parity /modules/vescape-core/ios/appstatus/AppStatus.swift `CommunityMessageType`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/appstatus/AppStatus.kt `CommunityMessageType`
 */
export type CommunityMessageType = 'info' | 'warning' | 'critical'

/**
 * @parity /modules/vescape-core/ios/appstatus/AppStatus.swift `CommunityMessageActionType`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/appstatus/AppStatus.kt `CommunityMessageActionType`
 */
export type CommunityMessageActionType = 'primary' | 'secondary'

/**
 * @parity /modules/vescape-core/ios/appstatus/AppStatus.swift `CommunityMessageAction`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/appstatus/AppStatus.kt `CommunityMessageAction`
 */
export interface CommunityMessageAction {
  type: CommunityMessageActionType
  label: string
  url: string
}

/**
 * @parity /modules/vescape-core/ios/appstatus/AppStatus.swift `CommunityMessage`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/appstatus/AppStatus.kt `CommunityMessage`
 */
export interface CommunityMessage {
  id: string
  type: CommunityMessageType
  title: string | null
  body: string
  action: CommunityMessageAction | null
}

/**
 * @parity /modules/vescape-core/ios/appstatus/AppStatus.swift `AppStatusVersion`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/appstatus/AppStatus.kt `AppStatusVersion`
 */
export interface AppStatusVersion {
  installed: string
  latest: string
  status: AppVersionStatus
  message: string | null
}

/**
 * @parity /modules/vescape-core/ios/appstatus/AppStatus.swift `AppStatus`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/appstatus/AppStatus.kt `AppStatus`
 */
export interface AppStatus {
  version: AppStatusVersion
  messages: CommunityMessage[]
}

/**
 * @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `sendAppStatus`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `onAppStatus`
 */
export interface AppStatusEvent {
  status: AppStatus | null
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/breakers/BreakerCoordinator.kt `BreakersSnapshot`
 * @parity /modules/vescape-core/ios/breakers/BreakerCoordinator.swift `BreakersSnapshot`
 */
export interface BreakersSnapshot {
  breakers: string[]
  remote: string[]
  overrides: Record<string, boolean>
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `onBreakers`
 * @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `sendBreakers`
 */
export type BreakersEvent = BreakersSnapshot

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/serviceconfig/ServiceConfig.kt `ServiceConfig`
 * @parity /modules/vescape-core/ios/serviceconfig/ServiceConfig.swift `ServiceConfig`
 */
export interface ServiceConfig {
  mapboxToken: string | null
  mapyToken: string | null
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `onServiceConfig`
 * @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `sendServiceConfig`
 */
export interface ServiceConfigEvent {
  config: ServiceConfig
}

export type LegalRoadStatus = 'likelyLegal' | 'restricted' | 'notRoadLegal' | 'unknown'

export interface LegalPolicyDetails {
  vehicleScope: string
  where: string
  equipment: string
  insurance: string
  notes: string
}

export interface LegalPolicy {
  name: string
  code: string
  alpha3: string
  legalSpeedKmh: number | null
  warningSpeedKmh: number | null
  referenceSpeedKmh: number | null
  status: LegalRoadStatus
  confidence: 'high' | 'medium' | 'low'
  labelCoordinate: [number, number]
  speedLimitBasis: string
  warningText: string | null
  sourceUrl: string
  checkedAt: string
  details: LegalPolicyDetails
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LegalPolicyDocument.kt `LegalPolicyDocument`
 * @parity /modules/vescape-core/ios/location/LegalPolicyDocument.swift `LegalPolicyDocument`
 */
export interface LegalPolicyDocument {
  policies: readonly LegalPolicy[]
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `onLegalPolicies`
 * @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `sendLegalPolicies`
 */
interface LegalPoliciesEvent {
  json: string
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/weather/Weather.kt `WeatherIcon`
 * @parity /modules/vescape-core/ios/weather/Weather.swift `WeatherIcon`
 */
export type WeatherIconSlug =
  | 'sun'
  | 'moon'
  | 'cloud-sun'
  | 'cloud-moon'
  | 'cloud'
  | 'cloud-fog'
  | 'cloud-rain'
  | 'cloud-snow'
  | 'cloud-lightning'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/weather/Weather.kt `WeatherHour`
 * @parity /modules/vescape-core/ios/weather/Weather.swift `WeatherHour`
 */
export interface WeatherHour {
  minuteOfDay: number
  temperatureC: number
  weatherCode: number
  icon: WeatherIconSlug
  precipitationProbability: number
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/weather/Weather.kt `Weather`
 * @parity /modules/vescape-core/ios/weather/Weather.swift `Weather`
 */
export interface Weather {
  temperatureC: number
  weatherCode: number
  icon: WeatherIconSlug
  label: string
  precipitationProbability: number
  hourly: WeatherHour[]
  sunriseMinuteOfDay: number | null
  sunsetMinuteOfDay: number | null
  latitude: number
  longitude: number
  fetchedAtMs: number
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `onWeather`
 * @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `sendWeather`
 */
export interface WeatherEvent {
  weather: Weather | null
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/navigation/RerouteDistance.kt
 * @parity /modules/vescape-core/ios/navigation/NavigationController.swift `defaultRerouteDistanceMeters`
 */
export const NAVIGATION_REROUTE_DISTANCE = { defaultMeters: 50, minMeters: 1, maxMeters: 1000 }

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/navigation/NavigationController.kt `Navigation`
 * @parity /modules/vescape-core/ios/navigation/NavigationController.swift `Navigation`
 */
export interface Navigation {
  target: { latitude: number; longitude: number }
  profile: NavigationProfile
  computedAtMs: number
  revision: number
  automatic: boolean
  status: NavigationStatus
  distanceMeters: number
  durationSeconds: number
  coordinates: [longitude: number, latitude: number][]
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/navigation/NavigationController.kt `NavigationStatus`
 * @parity /modules/vescape-core/ios/navigation/NavigationController.swift `NavigationStatus`
 */
export type NavigationStatus = 'ready' | 'fetchFailed' | 'noPathFound'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/navigation/NavigationController.kt `NavigationProfile`
 * @parity /modules/vescape-core/ios/navigation/NavigationController.swift `NavigationProfile`
 */
export type NavigationProfile = 'walking' | 'cycling' | 'driving'

/**
 * @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `sendNavigation`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `onNavigation`
 */
export interface NavigationEvent {
  navigation: Navigation | null
  computing: boolean
  nearTarget: boolean
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/navigation/RouteProgress.kt `RouteProgress`
 * @parity /modules/vescape-core/ios/navigation/RouteProgress.swift `RouteProgress`
 */
export interface RouteProgress {
  navigationRevision: number
  segmentIndex: number
  segmentFraction: number
  deviationMeters: number
  latitude: number
  longitude: number
  remainingMeters: number
  remainingDurationSeconds: number | null
  bearingDeg: number
}

/**
 * @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `sendRouteProgress`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `onRouteProgress`
 */
export interface RouteProgressEvent {
  progress: RouteProgress | null
}

/**
 * @parity /modules/vescape-core/ios/auth/DeviceCredentialStore.swift
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/auth/DeviceCredentialStore.kt
 */
export type DeviceCredentialState = 'unavailable' | 'ready' | 'rejected'

export interface DeviceCredentialStatus {
  state: DeviceCredentialState
  accountId: string | null
  expiresAt: string | null
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncPolicy.swift `SyncActivity`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPolicy.kt `SyncActivity`
 */
export type SyncActivity =
  | 'signedOut'
  | 'deleting'
  | 'off'
  | 'upToDate'
  | 'pending'
  | 'syncing'
  | 'waitingForWifi'
  | 'offline'
  | 'serverUnreachable'
  | 'paused'

/**
 * @parity /modules/vescape-core/ios/sync/SyncTables.swift `SyncDeleteScope`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncTables.kt `SyncDeleteScope`
 */
export type SyncDeleteScope = 'rides' | 'places' | 'all'

/**
 * @parity /modules/vescape-core/ios/sync/SyncPolicy.swift `SyncPauseReason`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPolicy.kt `SyncPauseReason`
 */
export type SyncPauseReason = 'authentication' | 'protocol' | 'rowTooLarge'

/**
 * @parity /modules/vescape-core/ios/sync/SyncCoordinator.swift `SyncStatusSnapshot`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncCoordinator.kt `SyncStatusSnapshot`
 */
export interface SyncStatusSnapshot {
  activity: SyncActivity
  pauseReason: SyncPauseReason | null
  pendingRows: number
  pendingBytes: number
  uploadedRows: number
  totalRows: number
  downloadedRows: number
  lastSyncedAtMs: number | null
  wifiOnly: boolean
  syncEnabled: boolean
  ridesSyncEnabled: boolean
  placesSyncEnabled: boolean
  syncing: boolean
}

export type CriticalRideNotificationPermissionStatus =
  'not-determined' | 'denied' | 'authorized' | 'provisional' | 'ephemeral' | 'unknown'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `updateVirtualHeading`
 * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `updateVirtualHeading`
 */
export interface VirtualHeadingEvent {
  headingDeg: number | null
}

/**
 * @parity /modules/vescape-core/ios/VescapeCoreModule.swift `Events`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `Events`
 */
type VescapeCoreEvents = {
  onDevice: (event: DeviceFoundEvent) => void
  onDeviceLost: (event: DeviceLostEvent) => void
  onError: (event: ErrorEvent) => void
  onLiveState: (event: LiveStateEvent) => void
  onLiveTick: (event: TelemetryEvent) => void
  onLiveSeries: (event: LiveSeriesEvent) => void
  onFocusedSeries: (event: FocusedSeriesEvent) => void
  onBms: (event: BmsEvent) => void
  onBmsSeries: (event: NativeBmsSeriesEvent) => void
  onLocation: (event: LocationEvent) => void
  onVirtualHeading: (event: VirtualHeadingEvent) => void
  onBoardProbeProgress: (event: BoardProbeProgressEvent) => void
  onAppDataChanged: (event: AppDataChangedEvent) => void
}

/**
 * @parity /modules/vescape-core/ios/VescapeConfigModule.swift `Events`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `Events`
 */
type VescapeConfigEvents = {
  onBoardConfigValues: (event: BoardConfigValuesEvent) => void
  onMotorConfigValues: (event: MotorConfigValuesEvent) => void
  onBoardConfigChangeNotice: (event: BoardConfigChangeNoticeEvent) => void
  onBoardLights: (event: BoardLightsEvent) => void
}

/**
 * @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `Events`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `Events`
 */
type VescapeHistoryEvents = {
  onRideExportProgress: (event: RideExportProgressEvent) => void
  onMaintenanceState: (event: MaintenanceState) => void
  onBoardWarnings: (event: BoardWarningsEvent) => void
  onVescFaults: (event: VescFaultsEvent) => void
}

/**
 * @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `Events`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `Events`
 */
type VescapeSettingsEvents = {
  onAppStatus: (event: AppStatusEvent) => void
  onBreakers: (event: BreakersEvent) => void
  onServiceConfig: (event: ServiceConfigEvent) => void
  onLegalPolicies: (event: LegalPoliciesEvent) => void
  onNavigation: (event: NavigationEvent) => void
  onRouteProgress: (event: RouteProgressEvent) => void
  onWeather: (event: WeatherEvent) => void
}

/**
 * @parity /modules/vescape-core/ios/VescapeSocialModule.swift `Events`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `Events`
 */
type VescapeSocialEvents = {
  onRideTogetherConnection: (event: RideTogetherConnectionEvent) => void
  onRideTogetherError: (event: RideTogetherErrorEvent) => void
  onRideTogetherSignalAvailability: (event: RideTogetherSignalAvailability) => void
  onPublicRideStatus: (event: PublicRideStatus) => void
  onPublicRiders: (event: PublicRidersEvent) => void
  onPublicPins: (event: PublicPinsEvent) => void
  onRecentRiders: (event: RecentRidersEvent) => void
  onRideNotices: (event: RideNoticesEvent) => void
}

/**
 * @parity /modules/vescape-core/ios/VescapeSyncModule.swift `Events`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `Events`
 */
type VescapeSyncEvents = {
  onSyncStatusChange: (event: SyncStatusSnapshot) => void
}

/**
 * @parity /modules/vescape-core/ios/VescapeAccessoriesModule.swift `Events`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeAccessoriesModule.kt `Events`
 */
type VescapeAccessoriesEvents = {
  onAccessoryDevice: (event: AccessoryDeviceEvent) => void
  onAccessoryScanError: (event: AccessoryScanErrorEvent) => void
  onAccessoryState: (event: AccessoryStateEvent) => void
  onAccessoryReading: (event: AccessoryReadingEvent) => void
  onExternalBatteryDevice: (event: ExternalBatteryDeviceEvent) => void
  onExternalBatteryScanError: (event: ExternalBatteryScanErrorEvent) => void
  onExternalBatteryState: (event: ExternalBatteryStateEvent) => void
}

interface NativeEventEmitter<TEvents extends Record<string, (...args: never[]) => void>> {
  addListener<EventName extends keyof TEvents>(
    eventName: EventName,
    listener: TEvents[EventName],
  ): EventSubscription
  removeListener<EventName extends keyof TEvents>(
    eventName: EventName,
    listener: TEvents[EventName],
  ): void
  removeAllListeners(eventName: keyof TEvents): void
}

type VescapeCoreNativeModule = NativeEventEmitter<VescapeCoreEvents> & {
  scan(): void
  stopScan(): void
  setBoardSetupOpen(open: boolean): void
  exitApp(): void
  hideLaunchSplash(): Promise<void>
  refreshLocationDemand(): void
  setTelemetryRecordingEnabled(enabled: boolean): void
  setBmsSeriesFocused(focused: boolean): void
  setFocusedSeriesMetrics(metrics: string[]): void
  setLiveSeriesMetrics(metrics: string[]): void
  reloadAlertRules(): void
  getCriticalRideNotificationPermissionStatus(): Promise<CriticalRideNotificationPermissionStatus>
  requestCriticalRideNotificationPermission(): Promise<CriticalRideNotificationPermissionStatus>
  getAlertSounds(): AlertSound[]
  previewAlertSound(spec: AlertSpec): void
  previewWeatherAlert(
    kind: WeatherAlertPreviewKind,
    leadMinutes: number,
    percent: number | null,
  ): void
  playPackSound(pack: string, slot: PackSoundSlot): void
  mySounds(): Promise<MySoundsState>
  importMySound(uri: string, name: string): Promise<MySoundsState>
  renameMySound(id: string, name: string): Promise<MySoundsState>
  deleteMySound(id: string): Promise<MySoundsState>
  setSoundOverride(slot: SoundOverrideSlot, id: string | null): Promise<MySoundsState>
  startGeigerSimulation(spec: string, rangeDepth: number): void
  stopGeigerSimulation(): void
  startAlertTest(rules: AlertTestRule[]): void
  updateAlertTest(value: number): void
  stopAlertTest(): void
  selectBoard(boardId: string): Promise<void>
  stopBoard(): Promise<void>
  powerOffBoard(): Promise<BoardPowerOffOutcome>
  probeBoardLink(bleId: string, probeId: string): Promise<BoardProbeResult>
  finalizeBoardLink(
    probeId: string,
    boardId: string,
    bleId: string,
    candidate: BoardCandidate,
  ): Promise<BoardLink>
  cancelBoardProbe(probeId: string): void
  setDebugRecordingEnabled(enabled: boolean): void
  listDebugRecordings(): Promise<DebugRecording[]>
  listBundledDebugFixtures(): Promise<DebugFixture[]>
  exportDebugRecording(name: string): Promise<DatabaseBackupResult>
  deleteDebugRecording(name: string): Promise<void>
  startDebugReplay(name: string, options: DebugReplayOptions | null): Promise<void>
  getVirtualHubSettings(): VirtualHubSettings
  setVirtualHubMetroHost(host: string | null): VirtualHubSettings
  setVirtualHubOverrideUrl(url: string | null): VirtualHubSettings
  getVirtualHeading(): number | null
  setWatchRouteSpanM(spanM: number | null): void
  stopDebugReplay(): Promise<void>
  getDebugReplayState(): DebugReplayState | null
  setDebugReplayPaused(paused: boolean): DebugReplayState | null
  setDebugReplayLoop(loop: boolean): DebugReplayState | null
  dropDebugReplayLink(): DebugReplayState | null
  getPhoneBatteryLevel(): Promise<number | null>
  getLiveState(): LiveStateEvent
  getGroundClearanceTilt(): Promise<GroundClearanceTiltState>
  setSelectedBoard(boardId: string | null): void
}

type VescapeConfigNativeModule = NativeEventEmitter<VescapeConfigEvents> & {
  getBoardConfigValues(): Promise<BoardConfigValues | null>
  getLastKnownBoardConfigValues(boardId: string): Promise<BoardConfigValues | null>
  getBoardConfigSchema(schemaHash: string): Promise<BoardConfigSchema | null>
  getMotorConfigValues(): Promise<MotorConfigValues | null>
  getLastKnownMotorConfigValues(boardId: string): Promise<MotorConfigValues | null>
  getBoardConfigChangeNotice(boardId: string): Promise<BoardConfigChangeNotice | null>
  dismissBoardConfigChangeNotice(boardId: string): Promise<void>
  setBoardConfigChangeFieldIgnored(
    boardId: string,
    fieldId: string,
    ignored: boolean,
  ): Promise<void>
  clearIgnoredBoardConfigChangeFields(boardId: string): Promise<void>
  refreshBoardConfigValues(): Promise<BoardConfigValues>
  getRemoteTiltState(): Promise<RemoteTiltState | null>
  setRemoteTilt(value: number): Promise<boolean>
  lockRemoteTilt(value: number): Promise<boolean>
  releaseRemoteTilt(value: number, durationMs: number): Promise<boolean>
  stopRemoteTilt(): Promise<boolean>
  setBoardLights(enabled: boolean, headlightsEnabled: boolean): Promise<boolean>
  startBoardMove(input: number): Promise<boolean>
  stopBoardMove(): Promise<boolean>
  getTuneProfiles(boardId: string, refloatBaseVersion?: string | null): Promise<TuneProfile[]>
  ensureDefaultTuneProfile(boardId: string, refloatBaseVersion: string): Promise<TuneProfile | null>
  getTuneProfile(profileId: string): Promise<TuneProfile | null>
  createProfile(
    boardId: string,
    name: string,
    icon: string,
    color: string,
    fields: Record<string, TuneProfileFieldValue>,
    refloatBaseVersion: string,
  ): Promise<TuneProfile>
  renameProfile(profileId: string, name: string, icon: string, color: string): Promise<TuneProfile>
  deleteProfile(profileId: string): Promise<void>
  getBoardConfigRevisions(boardId: string, limit?: number | null): Promise<BoardConfigRevision[]>
  planBoardConfigRevert(boardId: string, revisionId: number): Promise<BoardConfigRevertPlan>
  exportBoardConfigXml(boardId: string): Promise<string>
  planBoardConfigXmlImport(boardId: string, xml: string): Promise<BoardConfigXmlImportPlan>
  copyProfileToBoard(
    profileId: string,
    targetBoardId: string,
    newName: string,
  ): Promise<TuneProfile>
  saveProfile(
    profileId: string,
    fields: Record<string, TuneProfileFieldValue>,
  ): Promise<TuneProfile>
  applyBoardConfigChangeset(
    boardId: string,
    changes: Record<string, TuneProfileFieldValue>,
    source?: Exclude<BoardConfigRevisionSource, 'external'> | null,
    expectedSchemaHash?: string | null,
  ): Promise<BoardConfigValues>
  pushProfileToBoard(profileId: string): Promise<BoardConfigValues>
}

type VescapeHistoryNativeModule = NativeEventEmitter<VescapeHistoryEvents> & {
  getTelemetryHistory(options: TelemetryHistoryOptions): Promise<TelemetryMinuteBucket[]>
  getRideHistoryPage(options: RideHistoryPageOptions): Promise<RideHistoryPage>
  countRideHistory(filter: RideHistoryFilter): Promise<number>
  getRideSession(id: string): Promise<RideHistorySession | null>
  getTelemetrySamples(options: {
    fromMs: number
    toMs: number
    boardId?: string
    limit?: number
  }): Promise<TelemetrySample[]>
  exportRideGpx(options: RideExportOptions): Promise<RideExportFile>
  exportRideCsv(options: RideExportOptions): Promise<RideExportFile>
  exportRideFloaty(options: RideExportOptions): Promise<RideExportFile>
  exportLiveTelemetryCsv(): Promise<RideExportFile>
  exportRides(options: {
    selection: RideSelection
    format: RideExportFormat
  }): Promise<RideExportFile | null>
  cancelRideExport(): void
  deleteRides(selection: RideSelection): Promise<number>
  getHistoryRange(options: {
    fromMs: number
    toMs: number
    boardId?: string
    limit?: number
  }): Promise<NativeHistoryRange>
  getTelemetrySummary(): Promise<TelemetrySummary>
  getFavorites(): Promise<Favorite[]>
  createFavorite(options: CreateFavoriteOptions): Promise<Favorite>
  updateFavorite(id: string, options: UpdateFavoriteOptions): Promise<Favorite>
  deleteFavorite(id: string): Promise<boolean>
  getFavoriteMedia(favoriteId: string): Promise<FavoriteMedia[]>
  importFavoriteMedia(options: ImportFavoriteMediaOptions): Promise<FavoriteMedia>
  reportUiError(message: string, source?: string | null, stack?: string | null): void
  reportDiagnosticTest(): DiagnosticStatus
  getDiagnosticStatus(): DiagnosticStatus
  getDiagnosticEvents(options: DiagnosticEventOptions): Promise<LocalDiagnosticEvent[]>
  clearDiagnosticEvents(): Promise<void>
  getBoardWarnings(): Promise<BoardWarning[]>
  clearBoardWarning(boardId: string, kind: string): Promise<void>
  clearAllBoardWarnings(boardId: string): Promise<void>
  devInjectBoardWarning(
    boardId: string,
    kind: string,
    severity: BoardWarningSeverity,
    payloadJson: string,
  ): Promise<void>
  devReportCleanBoardWarning(boardId: string, kind: string): Promise<void>
  getVescFaults(): Promise<VescFaultOccurrence[]>
  setVescFaultDismissed(id: string, dismissed: boolean): Promise<void>
  getVescFaultCapture(occurrenceId: string): Promise<VescFaultCaptureDetail | null>
  readVescFaultLog(boardId: string): Promise<string>
  getDatabaseSizeBytes(): Promise<number>
  backupDatabase(): Promise<DatabaseBackupResult>
  restoreDatabase(uri: string): Promise<void>
  getProfileStatsSnapshot(options: ProfileStatsSnapshotOptions): Promise<ProfileStatsSnapshot>
  getDayStats(day: RideDay): Promise<ProfileStats>
  getRecentRideStats(sinceMs: number): Promise<ProfileStats>
  getMaintenanceState(): MaintenanceState
  getDiagnosticStats(): Promise<DiagnosticStats>
  deleteTelemetryRange(options: TelemetryDeleteRangeOptions): Promise<number>
  clearTelemetryHistory(): Promise<void>
}

type VescapeSettingsNativeModule = NativeEventEmitter<VescapeSettingsEvents> & {
  getBoards(): Promise<Board[]>
  upsertBoard(board: BoardInput, initialAlerts: InitialBoardAlerts | null): Promise<void>
  deleteBoard(id: string): Promise<void>
  getAlertRules(boardId: string): Promise<AlertRule[]>
  getAlertPresets(boardId: string): Promise<Record<AlertPresetMetric, string>>
  previewAlertPreset(
    metric: AlertPresetMetric,
    spec: string,
    topSpeedKmh: number,
    hasBatteryConfig: boolean,
    distanceUnit: DistanceUnit,
  ): AlertTestRule[]
  applyAlertPreset(
    boardId: string,
    metric: string,
    level: string | null,
    geiger: string | null,
    match: boolean | null,
  ): Promise<void>
  upsertAlertRule(rule: AlertRule): Promise<void>
  setAlertRuleEnabled(boardId: string, id: string, enabled: boolean): Promise<void>
  deleteAlertRule(boardId: string, id: string): Promise<void>
  getPlaces(): Promise<Place[]>
  upsertPlace(place: Place): Promise<void>
  deletePlace(id: string): Promise<void>
  setDirectionPoint(latitude: number | null, longitude: number | null): Promise<void>
  recomputeNavigation(): Promise<void>
  setNavigationProfile(profile: NavigationProfile): Promise<void>
  getSettings(): Promise<AppSettings>
  refreshLegalPolicy(): Promise<void>
  setLegalMode(boardId: string, enabled: boolean): Promise<void>
  updateSetting(
    key: string,
    value: number | boolean | string | string[] | Record<string, unknown> | null,
  ): Promise<void>
  getAppStatus(): AppStatus | null
  getBreakers(): BreakersSnapshot
  setBreakerOverride(key: string, enabled: boolean | null): void
  getServiceConfig(): ServiceConfig
  getLegalPolicies(): string
  getWeather(): Weather | null
  refreshWeather(): void
  getWeatherAlertThresholds(): WeatherAlertThresholds
}

type VescapeSocialNativeModule = NativeEventEmitter<VescapeSocialEvents> & {
  startRideTogetherObserve(serverUrl: string): void
  stopRideTogetherObserve(): void
  sendRideTogetherSignal(kind: RiderSignalKind): void
  clearRideTogetherSignal(): void
  sendRideTogetherHazard(kind: RideHazardKind): void
  clearRideTogetherHazard(): void
  setPublicRide(on: boolean, until: number | null): void
  setPublicRideVisibility(visibility: PublicRideVisibility): void
  setManualPublicRideSharing(enabled: boolean): void
  watchPublicRiders(): void
  stopWatchingPublicRiders(): void
  getRideNotices(): RideNotice[]
  dismissRideNotice(id: number, rev: number): void
  devPostRideNotice(notice: DevRideNoticeParams): void
  devClearRideNotice(key: string): void
  mapTile(z: number, x: number, y: number): Promise<string | null>
  searchMap(query: string, limit: number, proximity: string | null): Promise<string>
  reverseGeocodeMap(latitude: number, longitude: number): Promise<string>
  getNearbyMapPoints(
    latitude: number,
    longitude: number,
    radiusMeters: number,
  ): Promise<NearbyMapPoints>
  createMapPoint(values: MapPointValues): Promise<MapPoint>
  updateMapPoint(id: string, patch: MapPointPatch): Promise<MapPoint>
  deleteMapPoint(id: string): Promise<void>
  setMapPointReaction(id: string, reaction: MapPointReaction | null): Promise<void>
  getRiderProfile(): Promise<RiderProfile | null>
  saveRiderProfile(nick: string, nationality: string | null): Promise<RiderProfile>
  searchRiders(nick: string): Promise<RiderProfile[]>
  getRider(accountId: string): Promise<RiderDetail | null>
  getFriends(): Promise<Friends>
  sendFriendRequest(accountId: string): Promise<FriendRequestStatus>
  acceptFriendRequest(accountId: string): Promise<void>
  deleteFriendRequest(accountId: string): Promise<void>
  removeFriend(accountId: string): Promise<void>
  getRodeWith(from: string, to: string): Promise<RodeWithCrewRide[]>
  getFriendRides(
    accountId: string,
    limit: number | null,
    before: string | null,
  ): Promise<FriendRidesPage>
  getFriendRideTrack(accountId: string, from: string, to: string): Promise<PublicTrackPoint[]>
}

type VescapeSyncNativeModule = NativeEventEmitter<VescapeSyncEvents> & {
  provisionDeviceCredential(
    serverUrl: string,
    deviceToken: string,
    accountId: string,
  ): Promise<DeviceCredentialStatus>
  getDeviceCredentialState(): DeviceCredentialStatus
  revokeDeviceCredential(): Promise<void>
  clearDeviceCredential(): void
  teardownSyncForAccountDeletion(): Promise<void>
  getSyncStatus(): Promise<SyncStatusSnapshot>
  triggerSync(): Promise<void>
  setSyncWifiOnly(enabled: boolean): Promise<SyncStatusSnapshot>
  setSyncEnabled(enabled: boolean): Promise<SyncStatusSnapshot>
  setSyncRidesEnabled(enabled: boolean): Promise<SyncStatusSnapshot>
  setSyncPlacesEnabled(enabled: boolean): Promise<SyncStatusSnapshot>
  deleteSyncServerCopy(scope: SyncDeleteScope): Promise<SyncStatusSnapshot>
  requestAppleAuthorizationCode(): Promise<string | null>
  openAppUpdate(): void
}

type VescapeAccessoriesNativeModule = NativeEventEmitter<VescapeAccessoriesEvents> & {
  setExternalBatteryScanning(scanning: boolean): void
  setWatchedExternalBatteries(batteryIds: string[]): void
  startExternalBatteryCandidate(deviceId: string, type: string): void
  stopExternalBatteryCandidate(): void
  saveExternalBatteryCandidate(name: string, boardId: string | null): Promise<string | null>
  linkExternalBatteryCandidate(batteryId: string): Promise<boolean>
  updateExternalBattery(batteryId: string, name: string, boardId: string | null): Promise<boolean>
  deleteExternalBattery(batteryId: string): Promise<boolean>
  startAccessoryScan(): void
  stopAccessoryScan(): void
  cancelAccessoryInspection(): void
  inspectAccessory(deviceId: string): Promise<AccessoryInspection>
  enrollAccessory(deviceId: string): Promise<AccessoryEnrollment>
  forgetAccessory(accessoryId: string): Promise<boolean>
  getAccessories(): SavedAccessory[]
  setAccessoryCapabilityEnabled(
    accessoryId: string,
    capabilityId: string,
    enabled: boolean,
  ): Promise<boolean>
  setAccessorySamplingRate(
    accessoryId: string,
    capabilityId: string,
    rateHz: number,
  ): Promise<boolean>
  saveBrakeLightSettings(
    accessoryId: string,
    capabilityId: string,
    sensitivity: number,
    parked: string,
  ): Promise<boolean>
  setBrakeLightPreview(
    accessoryId: string,
    capabilityId: string,
    mode: BrakeLightMode | null,
  ): Promise<boolean>
  setAccessoryPreview(accessoryId: string, capabilityId: string, open: boolean): void
  saveGroundClearanceCalibration(
    accessoryId: string,
    capabilityId: string,
    nearCm: number,
    farCm: number,
    direction: string,
    strengthPercent: number,
  ): Promise<GroundClearanceSaveResult>
  clearGroundClearanceCalibration(accessoryId: string, capabilityId: string): Promise<boolean>
  setCompanionPresenceEnabled(enabled: boolean): Promise<void>
  getCompanionPresenceBoards(): Promise<CompanionPresenceBoard[]>
  addCompanionPresenceBoard(boardId: string): Promise<void>
  removeCompanionPresenceBoard(boardId: string): Promise<void>
}

const coreNative = requireNativeModule<VescapeCoreNativeModule>('VescapeCore')
const configNative = requireNativeModule<VescapeConfigNativeModule>('VescapeConfig')
const historyNative = requireNativeModule<VescapeHistoryNativeModule>('VescapeHistory')
const settingsNative = requireNativeModule<VescapeSettingsNativeModule>('VescapeSettings')
const socialNative = requireNativeModule<VescapeSocialNativeModule>('VescapeSocial')
const syncNative = requireNativeModule<VescapeSyncNativeModule>('VescapeSync')
const accessoriesNative = requireNativeModule<VescapeAccessoriesNativeModule>('VescapeAccessories')
const SMOKE_FAKE_SCAN = process.env.EXPO_PUBLIC_SMOKE === '1'

export function scan(): void {
  if (SMOKE_FAKE_SCAN) {
    smokeFakeScan.scan()
    return
  }

  coreNative.scan()
}

export function stopScan(): void {
  if (SMOKE_FAKE_SCAN) {
    smokeFakeScan.stopScan()
    return
  }

  coreNative.stopScan()
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `setBoardSetupOpen`
 * @parity /modules/vescape-core/ios/VescapeCoreModule.swift `setBoardSetupOpen`
 */
export function setBoardSetupOpen(open: boolean): void {
  coreNative.setBoardSetupOpen(open)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeAccessoriesModule.kt `setExternalBatteryScanning`
 * @parity /modules/vescape-core/ios/VescapeAccessoriesModule.swift `setExternalBatteryScanning`
 */
export function setExternalBatteryScanning(scanning: boolean): void {
  accessoriesNative.setExternalBatteryScanning(scanning)
}

export function setWatchedExternalBatteries(batteryIds: string[]): void {
  accessoriesNative.setWatchedExternalBatteries(batteryIds)
}

export function startExternalBatteryCandidate(deviceId: string, type: string): void {
  accessoriesNative.startExternalBatteryCandidate(deviceId, type)
}

export function stopExternalBatteryCandidate(): void {
  accessoriesNative.stopExternalBatteryCandidate()
}

export function saveExternalBatteryCandidate(
  name: string,
  boardId: string | null,
): Promise<string | null> {
  return accessoriesNative.saveExternalBatteryCandidate(name, boardId)
}

export function linkExternalBatteryCandidate(batteryId: string): Promise<boolean> {
  return accessoriesNative.linkExternalBatteryCandidate(batteryId)
}

export function updateExternalBattery(
  batteryId: string,
  name: string,
  boardId: string | null,
): Promise<boolean> {
  return accessoriesNative.updateExternalBattery(batteryId, name, boardId)
}

export function deleteExternalBattery(batteryId: string): Promise<boolean> {
  return accessoriesNative.deleteExternalBattery(batteryId)
}

export function startAccessoryScan(): void {
  accessoriesNative.startAccessoryScan()
}

export function stopAccessoryScan(): void {
  accessoriesNative.stopAccessoryScan()
}

export function inspectAccessory(deviceId: string): Promise<AccessoryInspection> {
  return accessoriesNative.inspectAccessory(deviceId)
}

export function cancelAccessoryInspection(): void {
  accessoriesNative.cancelAccessoryInspection()
}

export function enrollAccessory(deviceId: string): Promise<AccessoryEnrollment> {
  return accessoriesNative.enrollAccessory(deviceId)
}

export function forgetAccessory(accessoryId: string): Promise<boolean> {
  return accessoriesNative.forgetAccessory(accessoryId)
}

export function setAccessoryPreview(
  accessoryId: string,
  capabilityId: string,
  open: boolean,
): void {
  accessoriesNative.setAccessoryPreview(accessoryId, capabilityId, open)
}

export function saveGroundClearanceCalibration(
  accessoryId: string,
  capabilityId: string,
  calibration: {
    nearCm: number
    farCm: number
    direction: GroundClearanceDirection
    strengthPercent: number
  },
): Promise<GroundClearanceSaveResult> {
  return accessoriesNative.saveGroundClearanceCalibration(
    accessoryId,
    capabilityId,
    calibration.nearCm,
    calibration.farCm,
    calibration.direction,
    calibration.strengthPercent,
  )
}

export function clearGroundClearanceCalibration(
  accessoryId: string,
  capabilityId: string,
): Promise<boolean> {
  return accessoriesNative.clearGroundClearanceCalibration(accessoryId, capabilityId)
}

export function getAccessories(): SavedAccessory[] {
  return accessoriesNative.getAccessories()
}

export function refreshLocationDemand(): void {
  coreNative.refreshLocationDemand()
}

export function startRideTogetherObserve(serverUrl: string): void {
  socialNative.startRideTogetherObserve(serverUrl)
}

export function stopRideTogetherObserve(): void {
  socialNative.stopRideTogetherObserve()
}

export function sendRideTogetherSignal(kind: RiderSignalKind): void {
  socialNative.sendRideTogetherSignal(kind)
}

export function clearRideTogetherSignal(): void {
  socialNative.clearRideTogetherSignal()
}

export function sendRideTogetherHazard(kind: RideHazardKind): void {
  socialNative.sendRideTogetherHazard(kind)
}

export function clearRideTogetherHazard(): void {
  socialNative.clearRideTogetherHazard()
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `setPublicRide`
 * @parity /modules/vescape-core/ios/VescapeSocialModule.swift `setPublicRide`
 */
export function setPublicRide(on: boolean, until: number | null): void {
  socialNative.setPublicRide(on, until)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `setPublicRideVisibility`
 * @parity /modules/vescape-core/ios/VescapeSocialModule.swift `setPublicRideVisibility`
 */
export function setPublicRideVisibility(visibility: PublicRideVisibility): void {
  socialNative.setPublicRideVisibility(visibility)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `setManualPublicRideSharing`
 * @parity /modules/vescape-core/ios/VescapeSocialModule.swift `setManualPublicRideSharing`
 */
export function setManualPublicRideSharing(enabled: boolean): void {
  socialNative.setManualPublicRideSharing(enabled)
}

export function watchPublicRiders(): void {
  socialNative.watchPublicRiders()
}

export function stopWatchingPublicRiders(): void {
  socialNative.stopWatchingPublicRiders()
}

export function setTelemetryRecordingEnabled(enabled: boolean): void {
  coreNative.setTelemetryRecordingEnabled(enabled)
}

export function setBmsSeriesFocused(focused: boolean): void {
  coreNative.setBmsSeriesFocused(focused)
}

export function setFocusedSeriesMetrics(metrics: string[]): void {
  coreNative.setFocusedSeriesMetrics(metrics)
}

export function setLiveSeriesMetrics(metrics: string[]): void {
  coreNative.setLiveSeriesMetrics(metrics)
}

export function reloadAlertRules(): void {
  coreNative.reloadAlertRules()
}

export async function getCriticalRideNotificationPermissionStatus(): Promise<CriticalRideNotificationPermissionStatus> {
  try {
    return await coreNative.getCriticalRideNotificationPermissionStatus()
  } catch {
    return 'unknown'
  }
}

export async function requestCriticalRideNotificationPermission(): Promise<CriticalRideNotificationPermissionStatus> {
  try {
    return await coreNative.requestCriticalRideNotificationPermission()
  } catch {
    return 'unknown'
  }
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `alertSoundMaps`
 * @parity /modules/vescape-core/ios/alerts/AlertAudioPlayer.swift `alertSoundChoices`
 */
const FALLBACK_SOUNDS: AlertSound[] = [
  { name: 'Info', uri: 'alert:info', category: 'single' },
  { name: 'Warning', uri: 'alert:warning', category: 'single' },
  { name: 'Critical', uri: 'alert:critical', category: 'single' },
  { name: 'Soft', uri: 'geiger:soft', category: 'geiger' },
  { name: 'Mid', uri: 'geiger:mid', category: 'geiger' },
  { name: 'Hard', uri: 'geiger:hard', category: 'geiger' },
]

export function getAlertSounds(): AlertSound[] {
  try {
    return coreNative.getAlertSounds()
  } catch {
    return FALLBACK_SOUNDS
  }
}

export function previewAlertSound(spec: AlertSpec): void {
  coreNative.previewAlertSound(spec)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/weather/WeatherAlerts.kt `WeatherAlertKind`
 * @parity /modules/vescape-core/ios/weather/WeatherAlerts.swift `WeatherAlertKind`
 */
export type WeatherAlertPreviewKind = 'storm' | 'wind' | 'rain'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `previewWeatherAlert`
 * @parity /modules/vescape-core/ios/VescapeCoreModule.swift `previewWeatherAlert`
 */
export function previewWeatherAlert(
  kind: WeatherAlertPreviewKind,
  leadMinutes: number,
  percent: number | null,
): void {
  coreNative.previewWeatherAlert(kind, leadMinutes, percent)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/EffectsPacks.kt
 * @parity /modules/vescape-core/ios/alerts/EffectsPacks.swift
 */
export type PackSoundSlot = SoundOverrideSlot | 'cue.ride.end'

export type SoundOverrideSlot =
  | 'severity.positive'
  | 'severity.info'
  | 'severity.warning'
  | 'severity.critical'
  | 'cue.on'
  | 'cue.off'
  | 'cue.rideTogether.created'
  | 'cue.rideTogether.joined'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/MySounds.kt
 * @parity /modules/vescape-core/ios/alerts/MySounds.swift
 */
export interface MySoundsState {
  sounds: { id: string; name: string }[]
  overrides: Partial<Record<SoundOverrideSlot, string>>
}
export const mySounds = (): Promise<MySoundsState> => coreNative.mySounds()
export const importMySound = (uri: string, name: string): Promise<MySoundsState> =>
  coreNative.importMySound(uri, name)
export const renameMySound = (id: string, name: string): Promise<MySoundsState> =>
  coreNative.renameMySound(id, name)
export const deleteMySound = (id: string): Promise<MySoundsState> => coreNative.deleteMySound(id)
export const setSoundOverride = (
  slot: SoundOverrideSlot,
  id: string | null,
): Promise<MySoundsState> => coreNative.setSoundOverride(slot, id)

export const mapTile = (z: number, x: number, y: number): Promise<string | null> =>
  socialNative.mapTile(z, x, y)

export function playPackSound(pack: string, slot: PackSoundSlot): void {
  coreNative.playPackSound(pack, slot)
}

export function startGeigerSimulation(spec: string, rangeDepth: number): void {
  try {
    coreNative.startGeigerSimulation(spec, rangeDepth)
  } catch {
    // intentional-suppression: preview audio is best effort and must not break the screen.
  }
}

export function stopGeigerSimulation(): void {
  try {
    coreNative.stopGeigerSimulation()
  } catch {
    // intentional-suppression: preview audio is best effort and must not break the screen.
  }
}

export function startAlertTest(rules: AlertTestRule[]): void {
  try {
    coreNative.startAlertTest(rules)
  } catch {
    // intentional-suppression: preview audio is best effort and must not break the screen.
  }
}

export function updateAlertTest(value: number): void {
  try {
    coreNative.updateAlertTest(value)
  } catch {
    // intentional-suppression: preview audio is best effort and must not break the screen.
  }
}

export function stopAlertTest(): void {
  try {
    coreNative.stopAlertTest()
  } catch {
    // intentional-suppression: preview audio is best effort and must not break the screen.
  }
}

export async function selectBoard(boardId: string): Promise<void> {
  return coreNative.selectBoard(boardId)
}

export async function stopBoard(): Promise<void> {
  return coreNative.stopBoard()
}

/**
 * @parity /modules/vescape-core/ios/VescapeCoreModule.swift `powerOffBoard`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `powerOffBoard`
 */
export async function powerOffBoard(): Promise<BoardPowerOffOutcome> {
  return coreNative.powerOffBoard()
}

export function hideLaunchSplash(): Promise<void> {
  return coreNative.hideLaunchSplash()
}

export function exitApp(): void {
  coreNative.exitApp()
}

export async function probeBoardLink(bleId: string, probeId: string): Promise<BoardProbeResult> {
  return coreNative.probeBoardLink(bleId, probeId)
}

/**
 * @parity /modules/vescape-core/core/swift/connection/BoardLinkFlow.swift `BoardLinkFlow`
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardLinkFlow.kt `BoardLinkFlow`
 */
export async function finalizeBoardLink(
  probeId: string,
  boardId: string,
  bleId: string,
  candidate: BoardCandidate,
): Promise<BoardLink> {
  return coreNative.finalizeBoardLink(probeId, boardId, bleId, candidate)
}

export function cancelBoardProbe(probeId: string): void {
  coreNative.cancelBoardProbe(probeId)
}

export function setDebugRecordingEnabled(enabled: boolean): void {
  coreNative.setDebugRecordingEnabled(enabled)
}

export async function listDebugRecordings(): Promise<DebugRecording[]> {
  return coreNative.listDebugRecordings()
}

export async function listBundledDebugFixtures(): Promise<DebugFixture[]> {
  return coreNative.listBundledDebugFixtures()
}

export async function exportDebugRecording(name: string): Promise<DatabaseBackupResult> {
  return coreNative.exportDebugRecording(name)
}

export async function deleteDebugRecording(name: string): Promise<void> {
  return coreNative.deleteDebugRecording(name)
}

export async function startDebugReplay(name: string, options?: DebugReplayOptions): Promise<void> {
  return coreNative.startDebugReplay(name, options ?? null)
}

export function getVirtualHubSettings(): VirtualHubSettings {
  return coreNative.getVirtualHubSettings()
}

export function setVirtualHubMetroHost(host: string | null): VirtualHubSettings {
  return coreNative.setVirtualHubMetroHost(host)
}

export function setVirtualHubOverrideUrl(url: string | null): VirtualHubSettings {
  return coreNative.setVirtualHubOverrideUrl(url)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `getVirtualHeading`
 * @parity /modules/vescape-core/ios/VescapeCoreModule.swift `getVirtualHeading`
 */
export function getVirtualHeading(): number | null {
  return coreNative.getVirtualHeading()
}

export async function stopDebugReplay(): Promise<void> {
  return coreNative.stopDebugReplay()
}

export function getDebugReplayState(): DebugReplayState | null {
  return coreNative.getDebugReplayState()
}

export function setDebugReplayPaused(paused: boolean): DebugReplayState | null {
  return coreNative.setDebugReplayPaused(paused)
}

export function setDebugReplayLoop(loop: boolean): DebugReplayState | null {
  return coreNative.setDebugReplayLoop(loop)
}

export function dropDebugReplayLink(): DebugReplayState | null {
  return coreNative.dropDebugReplayLink()
}

export function reportUiError(
  message: string,
  source?: string | null,
  stack?: string | null,
): void {
  historyNative.reportUiError(message, source ?? null, stack ?? null)
}

export function reportDiagnosticTest(): DiagnosticStatus {
  return historyNative.reportDiagnosticTest()
}

export function getDiagnosticStatus(): DiagnosticStatus {
  return historyNative.getDiagnosticStatus()
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `getPhoneBatteryLevel`
 * @parity /modules/vescape-core/ios/VescapeCoreModule.swift `getPhoneBatteryLevel`
 */
export async function getPhoneBatteryLevel(): Promise<number | null> {
  return coreNative.getPhoneBatteryLevel()
}

export function getLiveState(): LiveStateEvent {
  return coreNative.getLiveState()
}

export function getAppStatus(): AppStatus | null {
  return settingsNative.getAppStatus()
}

export function getBreakers(): BreakersSnapshot {
  return settingsNative.getBreakers()
}

export function setBreakerOverride(key: string, enabled: boolean | null): void {
  settingsNative.setBreakerOverride(key, enabled)
}

export function getServiceConfig(): ServiceConfig {
  return settingsNative.getServiceConfig()
}

export function getLegalPolicies(): LegalPolicyDocument {
  return JSON.parse(settingsNative.getLegalPolicies()) as LegalPolicyDocument
}

export function getWeather(): Weather | null {
  return settingsNative.getWeather()
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `getWeatherAlertThresholds`
 * @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `getWeatherAlertThresholds`
 */
export type WeatherAlertThresholds = Partial<
  Record<WeatherAlertLevel, { gustKmh: number; rainPercent: number }>
>

export function getWeatherAlertThresholds(): WeatherAlertThresholds {
  return settingsNative.getWeatherAlertThresholds()
}

export function refreshWeather(): void {
  settingsNative.refreshWeather()
}

export async function provisionDeviceCredential(
  serverUrl: string,
  deviceToken: string,
  accountId: string,
): Promise<DeviceCredentialStatus> {
  return syncNative.provisionDeviceCredential(serverUrl, deviceToken, accountId)
}

export function getDeviceCredentialState(): DeviceCredentialStatus {
  return syncNative.getDeviceCredentialState()
}

export async function revokeDeviceCredential(): Promise<void> {
  return syncNative.revokeDeviceCredential()
}

export function clearDeviceCredential(): void {
  syncNative.clearDeviceCredential()
}

/**
 * @parity /modules/vescape-core/ios/VescapeSyncModule.swift `teardownSyncForAccountDeletion`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `teardownSyncForAccountDeletion`
 */
export async function teardownSyncForAccountDeletion(): Promise<void> {
  return syncNative.teardownSyncForAccountDeletion()
}

/**
 * @parity /modules/vescape-core/ios/VescapeSyncModule.swift `getSyncStatus`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `getSyncStatus`
 */
export async function getSyncStatus(): Promise<SyncStatusSnapshot> {
  return syncNative.getSyncStatus()
}

/**
 * @parity /modules/vescape-core/ios/VescapeSyncModule.swift `triggerSync`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `triggerSync`
 */
export async function triggerSync(): Promise<void> {
  return syncNative.triggerSync()
}

/**
 * @parity /modules/vescape-core/ios/VescapeSyncModule.swift `setSyncWifiOnly`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `setSyncWifiOnly`
 */
export async function setSyncWifiOnly(enabled: boolean): Promise<SyncStatusSnapshot> {
  return syncNative.setSyncWifiOnly(enabled)
}

/**
 * @parity /modules/vescape-core/ios/VescapeSyncModule.swift `setSyncEnabled`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `setSyncEnabled`
 */
export async function setSyncEnabled(enabled: boolean): Promise<SyncStatusSnapshot> {
  return syncNative.setSyncEnabled(enabled)
}

/**
 * @parity /modules/vescape-core/ios/VescapeSyncModule.swift `setSyncRidesEnabled`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `setSyncRidesEnabled`
 */
export async function setSyncRidesEnabled(enabled: boolean): Promise<SyncStatusSnapshot> {
  return syncNative.setSyncRidesEnabled(enabled)
}

/**
 * @parity /modules/vescape-core/ios/VescapeSyncModule.swift `setSyncPlacesEnabled`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `setSyncPlacesEnabled`
 */
export async function setSyncPlacesEnabled(enabled: boolean): Promise<SyncStatusSnapshot> {
  return syncNative.setSyncPlacesEnabled(enabled)
}

/**
 * @parity /modules/vescape-core/ios/VescapeSyncModule.swift `deleteSyncServerCopy`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `deleteSyncServerCopy`
 */
export async function deleteSyncServerCopy(scope: SyncDeleteScope): Promise<SyncStatusSnapshot> {
  return syncNative.deleteSyncServerCopy(scope)
}

/**
 * @parity /modules/vescape-core/ios/VescapeSyncModule.swift `requestAppleAuthorizationCode`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `requestAppleAuthorizationCode`
 */
export async function requestAppleAuthorizationCode(): Promise<string | null> {
  return syncNative.requestAppleAuthorizationCode()
}

/**
 * @parity /modules/vescape-core/ios/VescapeSyncModule.swift `openAppUpdate`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `openAppUpdate`
 */
export function openAppUpdate(): void {
  syncNative.openAppUpdate()
}

// @parity /modules/vescape-core/ios/VescapeConfigModule.swift `getRemoteTiltState`
// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `getRemoteTiltState`
export async function getRemoteTiltState(): Promise<RemoteTiltState | null> {
  return configNative.getRemoteTiltState()
}

/**
 * @parity /modules/vescape-core/ios/VescapeCoreModule.swift `getGroundClearanceTilt`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `getGroundClearanceTilt`
 */
export async function getGroundClearanceTilt(): Promise<GroundClearanceTiltState> {
  return coreNative.getGroundClearanceTilt()
}

export function setSelectedBoard(boardId: string | null): void {
  coreNative.setSelectedBoard(boardId)
}

export async function getTelemetryHistory(
  options: TelemetryHistoryOptions = {},
): Promise<TelemetryMinuteBucket[]> {
  return historyNative.getTelemetryHistory(options)
}

export async function getRideHistoryPage(
  options: RideHistoryPageOptions = {},
): Promise<RideHistoryPage> {
  return historyNative.getRideHistoryPage(options)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `countRideHistory`
 * @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `countRideHistory`
 */
export async function countRideHistory(filter: RideHistoryFilter = {}): Promise<number> {
  return historyNative.countRideHistory(filter)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `getRideSession`
 * @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `getRideSession`
 */
export async function getRideSession(id: string): Promise<RideHistorySession | null> {
  return historyNative.getRideSession(id)
}

export async function getTelemetrySamples(options: {
  fromMs: number
  toMs: number
  boardId?: string
  limit?: number
}): Promise<TelemetrySample[]> {
  return historyNative.getTelemetrySamples(options)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideExport.kt
 * @parity /modules/vescape-core/ios/telemetry/RideExport.swift
 */
export interface RideExportOptions {
  fromMs: number
  toMs: number
  boardId?: string
  name?: string
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideExport.kt
 * @parity /modules/vescape-core/ios/telemetry/RideExport.swift
 */
export interface RideExportFile {
  uri: string
  mimeType: string
  uti: string
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `exportRideGpx`
 * @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `exportRideGpx`
 */
export async function exportRideGpx(options: RideExportOptions): Promise<RideExportFile> {
  return historyNative.exportRideGpx(options)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `exportRideCsv`
 * @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `exportRideCsv`
 */
export async function exportRideCsv(options: RideExportOptions): Promise<RideExportFile> {
  return historyNative.exportRideCsv(options)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `exportRideFloaty`
 * @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `exportRideFloaty`
 */
export async function exportRideFloaty(options: RideExportOptions): Promise<RideExportFile> {
  return historyNative.exportRideFloaty(options)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `exportLiveTelemetryCsv`
 * @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `exportLiveTelemetryCsv`
 */
export async function exportLiveTelemetryCsv(): Promise<RideExportFile> {
  return historyNative.exportLiveTelemetryCsv()
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideBatch.kt
 * @parity /modules/vescape-core/ios/telemetry/RideBatch.swift
 */
export type RideSelection =
  { rides: RideExportOptions[] } | { filter: RideHistoryFilter; excludeIds: string[] }

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideBatch.kt `format`
 * @parity /modules/vescape-core/ios/telemetry/RideBatch.swift `format`
 */
export type RideExportFormat = 'gpx' | 'csv' | 'floaty'

export interface RideExportProgressEvent {
  done: number
  total: number
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `exportRides`
 * @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `exportRides`
 */
export async function exportRides(
  selection: RideSelection,
  format: RideExportFormat,
): Promise<RideExportFile | null> {
  return historyNative.exportRides({ selection, format })
}

export function cancelRideExport(): void {
  historyNative.cancelRideExport()
}

export function addRideExportProgressListener(
  cb: (event: RideExportProgressEvent) => void,
): EventSubscription {
  return historyNative.addListener('onRideExportProgress', cb)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `exportRides`
 * @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `exportRides`
 */
export async function deleteRides(selection: RideSelection): Promise<number> {
  return historyNative.deleteRides(selection)
}

export async function getHistoryRange(options: {
  fromMs: number
  toMs: number
  boardId?: string
  limit?: number
}): Promise<HistoryRange> {
  const range: NativeHistoryRange = await historyNative.getHistoryRange(options)
  return {
    boardSamples: decodeBoardSamples(range),
    chartSamples:
      range.chartColumns && range.chartCount != null
        ? decodeBoardSamples(range, range.chartColumns, range.chartCount)
        : decodeBoardSamples(range),
    gpsSamples: range.gpsSamples,
    markers: range.markers,
    exclusions: range.exclusions,
  }
}

export async function getTelemetrySummary(): Promise<TelemetrySummary> {
  return historyNative.getTelemetrySummary()
}

export async function getFavorites(): Promise<Favorite[]> {
  return historyNative.getFavorites()
}

export async function createFavorite(options: CreateFavoriteOptions): Promise<Favorite> {
  return historyNative.createFavorite(options)
}

export async function updateFavorite(
  id: string,
  options: UpdateFavoriteOptions,
): Promise<Favorite> {
  return historyNative.updateFavorite(id, options)
}

export async function deleteFavorite(id: string): Promise<boolean> {
  return historyNative.deleteFavorite(id)
}

export async function getFavoriteMedia(favoriteId: string): Promise<FavoriteMedia[]> {
  return historyNative.getFavoriteMedia(favoriteId)
}

export async function importFavoriteMedia(
  options: ImportFavoriteMediaOptions,
): Promise<FavoriteMedia> {
  return historyNative.importFavoriteMedia(options)
}

export async function getDiagnosticEvents(
  options: DiagnosticEventOptions = {},
): Promise<LocalDiagnosticEvent[]> {
  return historyNative.getDiagnosticEvents(options)
}

export async function clearDiagnosticEvents(): Promise<void> {
  return historyNative.clearDiagnosticEvents()
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/notices/RideNoticeEngine.kt `RideNotice`
 * @parity /modules/vescape-core/ios/notices/RideNoticeEngine.swift `RideNotice`
 */
export interface RideNotice {
  id: number
  rev: number
  key: string
  severity: 'critical' | 'warning' | 'info'
  title: string
  details: string
  postedAt: number
  location: { lat: number; lng: number } | null
  expiresAt: number | null
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `emitRideNotices`
 * @parity /modules/vescape-core/ios/VescapeSocialModule.swift `emitRideNotices`
 */
export interface RideNoticesEvent {
  notices: RideNotice[]
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `devPostRideNotice`
 * @parity /modules/vescape-core/ios/VescapeSocialModule.swift `devPostRideNotice`
 */
export interface DevRideNoticeParams {
  key: string
  revision: string
  severity: RideNotice['severity']
  title: string
  details: string
  postedAt: number
  lat?: number
  lng?: number
  expiresAt?: number
}

export function getRideNotices(): RideNotice[] {
  return socialNative.getRideNotices()
}

export function dismissRideNotice(id: number, rev: number): void {
  socialNative.dismissRideNotice(id, rev)
}

export function devPostRideNotice(notice: DevRideNoticeParams): void {
  socialNative.devPostRideNotice(notice)
}

export function devClearRideNotice(key: string): void {
  socialNative.devClearRideNotice(key)
}

export function addRideNoticesListener(cb: (event: RideNoticesEvent) => void): EventSubscription {
  return socialNative.addListener('onRideNotices', cb)
}

export async function getBoardWarnings(): Promise<BoardWarning[]> {
  return historyNative.getBoardWarnings()
}

export async function clearBoardWarning(boardId: string, kind: string): Promise<void> {
  return historyNative.clearBoardWarning(boardId, kind)
}

export async function clearAllBoardWarnings(boardId: string): Promise<void> {
  return historyNative.clearAllBoardWarnings(boardId)
}

export async function getBoardConfigValues(): Promise<BoardConfigValues | null> {
  return configNative.getBoardConfigValues()
}
/**
 * @parity /modules/vescape-core/ios/VescapeConfigModule.swift `getLastKnownBoardConfigValues`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `getLastKnownBoardConfigValues`
 */
export async function getLastKnownBoardConfigValues(
  boardId: string,
): Promise<BoardConfigValues | null> {
  return configNative.getLastKnownBoardConfigValues(boardId)
}

/**
 * @parity /modules/vescape-core/ios/VescapeConfigModule.swift `getBoardConfigSchema`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `getBoardConfigSchema`
 */
export async function getBoardConfigSchema(schemaHash: string): Promise<BoardConfigSchema | null> {
  return configNative.getBoardConfigSchema(schemaHash)
}

/**
 * @parity /modules/vescape-core/ios/VescapeConfigModule.swift `getMotorConfigValues`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `getMotorConfigValues`
 */
export async function getMotorConfigValues(): Promise<MotorConfigValues | null> {
  return configNative.getMotorConfigValues()
}

/**
 * @parity /modules/vescape-core/ios/VescapeConfigModule.swift `getLastKnownMotorConfigValues`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `getLastKnownMotorConfigValues`
 */
export async function getLastKnownMotorConfigValues(
  boardId: string,
): Promise<MotorConfigValues | null> {
  return configNative.getLastKnownMotorConfigValues(boardId)
}

export async function getBoardConfigChangeNotice(
  boardId: string,
): Promise<BoardConfigChangeNotice | null> {
  return configNative.getBoardConfigChangeNotice(boardId)
}
export async function dismissBoardConfigChangeNotice(boardId: string): Promise<void> {
  return configNative.dismissBoardConfigChangeNotice(boardId)
}

/**
 * @parity /modules/vescape-core/ios/VescapeConfigModule.swift `setBoardConfigChangeFieldIgnored`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `setBoardConfigChangeFieldIgnored`
 */
export async function setBoardConfigChangeFieldIgnored(
  boardId: string,
  fieldId: string,
  ignored: boolean,
): Promise<void> {
  return configNative.setBoardConfigChangeFieldIgnored(boardId, fieldId, ignored)
}

/**
 * @parity /modules/vescape-core/ios/VescapeConfigModule.swift `clearIgnoredBoardConfigChangeFields`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `clearIgnoredBoardConfigChangeFields`
 */
export async function clearIgnoredBoardConfigChangeFields(boardId: string): Promise<void> {
  return configNative.clearIgnoredBoardConfigChangeFields(boardId)
}

export async function devInjectBoardWarning(
  boardId: string,
  kind: string,
  severity: BoardWarningSeverity,
  payloadJson: string,
): Promise<void> {
  return historyNative.devInjectBoardWarning(boardId, kind, severity, payloadJson)
}

export async function devReportCleanBoardWarning(boardId: string, kind: string): Promise<void> {
  return historyNative.devReportCleanBoardWarning(boardId, kind)
}

export async function getVescFaults(): Promise<VescFaultOccurrence[]> {
  return historyNative.getVescFaults()
}

export async function setVescFaultDismissed(id: string, dismissed: boolean): Promise<void> {
  return historyNative.setVescFaultDismissed(id, dismissed)
}

export async function getVescFaultCapture(
  occurrenceId: string,
): Promise<VescFaultCaptureDetail | null> {
  return historyNative.getVescFaultCapture(occurrenceId)
}

/**
 * @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `readVescFaultLog`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `readVescFaultLog`
 */
export async function readVescFaultLog(boardId: string): Promise<string> {
  return historyNative.readVescFaultLog(boardId)
}

/**
 * @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `getDiagnosticStats`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `getDiagnosticStats`
 */
export async function getDiagnosticStats(): Promise<DiagnosticStats> {
  return historyNative.getDiagnosticStats()
}

export async function getDatabaseSizeBytes(): Promise<number> {
  return historyNative.getDatabaseSizeBytes()
}

export async function backupDatabase(): Promise<DatabaseBackupResult> {
  return historyNative.backupDatabase()
}

export async function restoreDatabase(uri: string): Promise<void> {
  return historyNative.restoreDatabase(uri)
}

// @parity /modules/vescape-core/ios/VescapeConfigModule.swift `refreshBoardConfigValues`
// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `refreshBoardConfigValues`
export async function refreshBoardConfigValues(): Promise<BoardConfigValues> {
  return configNative.refreshBoardConfigValues()
}

// @parity /modules/vescape-core/ios/VescapeConfigModule.swift `setRemoteTilt`
// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `setRemoteTilt`
export async function setRemoteTilt(value: number): Promise<boolean> {
  return configNative.setRemoteTilt(value)
}

// @parity /modules/vescape-core/ios/VescapeConfigModule.swift `lockRemoteTilt`
// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `lockRemoteTilt`
export async function lockRemoteTilt(value: number): Promise<boolean> {
  return configNative.lockRemoteTilt(value)
}

// @parity /modules/vescape-core/ios/VescapeConfigModule.swift `releaseRemoteTilt`
// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `releaseRemoteTilt`
export async function releaseRemoteTilt(value: number, durationMs: number): Promise<boolean> {
  return configNative.releaseRemoteTilt(value, durationMs)
}

// @parity /modules/vescape-core/ios/VescapeConfigModule.swift `stopRemoteTilt`
// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `stopRemoteTilt`
export async function stopRemoteTilt(): Promise<boolean> {
  return configNative.stopRemoteTilt()
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `lightsEventBody`
 * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `lightsEventBody`
 */
export interface BoardLightsEvent {
  enabled: boolean | null
  headlightsEnabled: boolean | null
}

export async function setBoardLights(
  enabled: boolean,
  headlightsEnabled: boolean,
): Promise<boolean> {
  return configNative.setBoardLights(enabled, headlightsEnabled)
}

/**
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/VescProtocol.kt `buildBoardMoveCommand`
 * @parity /modules/vescape-core/core/swift/protocol/VescProtocol.swift `buildBoardMoveCommand`
 */
export async function startBoardMove(input: number): Promise<boolean> {
  return configNative.startBoardMove(input)
}

export async function stopBoardMove(): Promise<boolean> {
  return configNative.stopBoardMove()
}

export async function getTuneProfiles(
  boardId: string,
  refloatBaseVersion?: string | null,
): Promise<TuneProfile[]> {
  return configNative.getTuneProfiles(boardId, refloatBaseVersion)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `ensureDefaultTuneProfile`
 * @parity /modules/vescape-core/ios/VescapeConfigModule.swift `ensureDefaultTuneProfile`
 */
export async function ensureDefaultTuneProfile(
  boardId: string,
  refloatBaseVersion: string,
): Promise<TuneProfile | null> {
  return configNative.ensureDefaultTuneProfile(boardId, refloatBaseVersion)
}

export async function getTuneProfile(profileId: string): Promise<TuneProfile | null> {
  return configNative.getTuneProfile(profileId)
}

export async function createProfile(
  boardId: string,
  name: string,
  icon: string,
  color: string,
  fields: Record<string, TuneProfileFieldValue>,
  refloatBaseVersion: string,
): Promise<TuneProfile> {
  return configNative.createProfile(boardId, name, icon, color, fields, refloatBaseVersion)
}

export async function renameProfile(
  profileId: string,
  name: string,
  icon: string,
  color: string,
): Promise<TuneProfile> {
  return configNative.renameProfile(profileId, name, icon, color)
}

export async function deleteProfile(profileId: string): Promise<void> {
  return configNative.deleteProfile(profileId)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `getBoardConfigRevisions`
 * @parity /modules/vescape-core/ios/VescapeConfigModule.swift `getBoardConfigRevisions`
 */
export async function getBoardConfigRevisions(
  boardId: string,
  limit?: number,
): Promise<BoardConfigRevision[]> {
  return configNative.getBoardConfigRevisions(boardId, limit ?? null)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `planBoardConfigRevert`
 * @parity /modules/vescape-core/ios/VescapeConfigModule.swift `planBoardConfigRevert`
 */
export async function planBoardConfigRevert(
  boardId: string,
  revisionId: number,
): Promise<BoardConfigRevertPlan> {
  return configNative.planBoardConfigRevert(boardId, revisionId)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `exportBoardConfigXml`
 * @parity /modules/vescape-core/ios/VescapeConfigModule.swift `exportBoardConfigXml`
 */
export async function exportBoardConfigXml(boardId: string): Promise<string> {
  return configNative.exportBoardConfigXml(boardId)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `planBoardConfigXmlImport`
 * @parity /modules/vescape-core/ios/VescapeConfigModule.swift `planBoardConfigXmlImport`
 */
export async function planBoardConfigXmlImport(
  boardId: string,
  xml: string,
): Promise<BoardConfigXmlImportPlan> {
  return configNative.planBoardConfigXmlImport(boardId, xml)
}

export async function copyProfileToBoard(
  profileId: string,
  targetBoardId: string,
  newName: string,
): Promise<TuneProfile> {
  return configNative.copyProfileToBoard(profileId, targetBoardId, newName)
}

export async function saveProfile(
  profileId: string,
  fields: Record<string, TuneProfileFieldValue>,
): Promise<TuneProfile> {
  return configNative.saveProfile(profileId, fields)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `applyBoardConfigChangeset`
 * @parity /modules/vescape-core/ios/VescapeConfigModule.swift `applyBoardConfigChangeset`
 */
export async function applyBoardConfigChangeset(
  boardId: string,
  changes: Record<string, TuneProfileFieldValue>,
  source?: Exclude<BoardConfigRevisionSource, 'external'>,
  expectedSchemaHash?: string | null,
): Promise<BoardConfigValues> {
  return configNative.applyBoardConfigChangeset(
    boardId,
    changes,
    source ?? null,
    expectedSchemaHash ?? null,
  )
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `pushProfileToBoard`
 * @parity /modules/vescape-core/ios/VescapeConfigModule.swift `pushProfileToBoard`
 */
export async function pushProfileToBoard(profileId: string): Promise<BoardConfigValues> {
  return configNative.pushProfileToBoard(profileId)
}

export async function getProfileStatsSnapshot(
  options?: ProfileStatsSnapshotOptions,
): Promise<ProfileStatsSnapshot> {
  return historyNative.getProfileStatsSnapshot(options ?? {})
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ProfileStatsRepositoryAndroid.kt `getDayStats`
 * @parity /modules/vescape-core/ios/telemetry/ProfileStatsRepository.swift `getDayStats`
 */
export async function getDayStats(day: RideDay): Promise<ProfileStats> {
  return historyNative.getDayStats(day)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ProfileStatsRepositoryAndroid.kt `getRecentRideStats`
 * @parity /modules/vescape-core/ios/telemetry/ProfileStatsRepository.swift `getRecentRideStats`
 */
export async function getRecentRideStats(sinceMs: number): Promise<ProfileStats> {
  return historyNative.getRecentRideStats(sinceMs)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `getMaintenanceState`
 * @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `getMaintenanceState`
 */
export function getMaintenanceState(): MaintenanceState {
  return historyNative.getMaintenanceState()
}

export async function deleteTelemetryRange(options: TelemetryDeleteRangeOptions): Promise<number> {
  return historyNative.deleteTelemetryRange(options)
}

export async function clearTelemetryHistory(): Promise<void> {
  return historyNative.clearTelemetryHistory()
}

export async function getBoards(): Promise<Board[]> {
  return settingsNative.getBoards()
}

export async function upsertBoard(
  board: BoardInput,
  initialAlerts?: InitialBoardAlerts,
): Promise<void> {
  return settingsNative.upsertBoard(
    board,
    initialAlerts
      ? { presets: initialAlerts.presets, rules: initialAlerts.rules.map(bridgeableAlertRule) }
      : null,
  )
}

export async function deleteBoard(id: string): Promise<void> {
  return settingsNative.deleteBoard(id)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `applyAlertPreset`
 * @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `applyAlertPreset`
 */
export type AlertPresetMetric = 'battery' | 'speed' | 'duty' | 'motor-temp' | 'controller-temp'
export type AlertPresetLevel = 'off' | 'safe' | 'normal' | 'minimal'

export type AlertPresetIntent =
  { level: AlertPresetLevel } | { geiger: 'soft' | 'mid' | 'hard' } | { match: boolean }

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `previewAlertPreset`
 * @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `previewAlertPreset`
 */
export function previewAlertPreset(
  metric: AlertPresetMetric,
  spec: string,
  options: {
    topSpeedKmh: number
    hasBatteryConfig: boolean
    distanceUnit?: DistanceUnit
  },
): AlertTestRule[] {
  return settingsNative.previewAlertPreset(
    metric,
    spec,
    options.topSpeedKmh,
    options.hasBatteryConfig,
    options.distanceUnit ?? 'km',
  )
}

export async function applyAlertPreset(
  boardId: string,
  metric: AlertPresetMetric,
  intent: AlertPresetIntent,
): Promise<void> {
  return settingsNative.applyAlertPreset(
    boardId,
    metric,
    'level' in intent ? intent.level : null,
    'geiger' in intent ? intent.geiger : null,
    'match' in intent ? intent.match : null,
  )
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `getAlertPresets`
 * @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `getAlertPresets`
 */
export async function getAlertPresets(boardId: string): Promise<Record<AlertPresetMetric, string>> {
  return settingsNative.getAlertPresets(boardId)
}

export async function getAlertRules(boardId: string): Promise<AlertRule[]> {
  return settingsNative.getAlertRules(boardId)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/AppDataRepository.kt `toAlertRuleEntity`
 * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `upsertAlertRule`
 */
function bridgeableAlertRule(rule: AlertRule): AlertRule {
  const { thresholdRule, ...fields } = rule
  return {
    ...withoutNulls(fields),
    ...(thresholdRule && { thresholdRule: withoutNulls(thresholdRule) }),
  } as AlertRule
}

function withoutNulls(fields: object): object {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null))
}

export async function upsertAlertRule(rule: AlertRule): Promise<void> {
  return settingsNative.upsertAlertRule(bridgeableAlertRule(rule))
}

export async function setAlertRuleEnabled(
  boardId: string,
  id: string,
  enabled: boolean,
): Promise<void> {
  return settingsNative.setAlertRuleEnabled(boardId, id, enabled)
}

export async function deleteAlertRule(boardId: string, id: string): Promise<void> {
  return settingsNative.deleteAlertRule(boardId, id)
}

// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `getPlaces`
// @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `getPlaces`
export async function getPlaces(): Promise<Place[]> {
  return settingsNative.getPlaces()
}

// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `upsertPlace`
// @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `upsertPlace`
export async function upsertPlace(place: Place): Promise<void> {
  return settingsNative.upsertPlace(place)
}

// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `deletePlace`
// @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `deletePlace`
export async function deletePlace(id: string): Promise<void> {
  return settingsNative.deletePlace(id)
}

export async function searchMap(
  query: string,
  limit: number,
  proximity: string | null,
): Promise<string> {
  return socialNative.searchMap(query, limit, proximity)
}

export async function reverseGeocodeMap(latitude: number, longitude: number): Promise<string> {
  return socialNative.reverseGeocodeMap(latitude, longitude)
}

export async function getRiderProfile(): Promise<RiderProfile | null> {
  return socialNative.getRiderProfile()
}

export async function saveRiderProfile(
  nick: string,
  nationality: string | null,
): Promise<RiderProfile> {
  return socialNative.saveRiderProfile(nick, nationality)
}

export async function searchRiders(prefix: string): Promise<RiderProfile[]> {
  return socialNative.searchRiders(prefix)
}

export async function getRider(accountId: string): Promise<RiderDetail | null> {
  return socialNative.getRider(accountId)
}

export async function getFriends(): Promise<Friends> {
  return socialNative.getFriends()
}

export async function sendFriendRequest(accountId: string): Promise<FriendRequestStatus> {
  return socialNative.sendFriendRequest(accountId)
}

export async function acceptFriendRequest(accountId: string): Promise<void> {
  return socialNative.acceptFriendRequest(accountId)
}

export async function deleteFriendRequest(accountId: string): Promise<void> {
  return socialNative.deleteFriendRequest(accountId)
}

export async function removeFriend(accountId: string): Promise<void> {
  return socialNative.removeFriend(accountId)
}

export async function getRodeWith(from: string, to: string): Promise<RodeWithCrewRide[]> {
  return socialNative.getRodeWith(from, to)
}

/**
 * @parity /modules/vescape-core/ios/VescapeSocialModule.swift `getFriendRides`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `getFriendRides`
 */
export async function getFriendRides(
  accountId: string,
  limit?: number,
  before?: string,
): Promise<FriendRidesPage> {
  return socialNative.getFriendRides(accountId, limit ?? null, before ?? null)
}

export async function getFriendRideTrack(
  accountId: string,
  from: string,
  to: string,
): Promise<PublicTrackPoint[]> {
  return socialNative.getFriendRideTrack(accountId, from, to)
}

export async function getNearbyMapPoints(
  latitude: number,
  longitude: number,
  radiusMeters: number,
): Promise<NearbyMapPoints> {
  return socialNative.getNearbyMapPoints(latitude, longitude, radiusMeters)
}

export async function createMapPoint(values: MapPointValues): Promise<MapPoint> {
  return socialNative.createMapPoint(values)
}

export async function updateMapPoint(id: string, patch: MapPointPatch): Promise<MapPoint> {
  return socialNative.updateMapPoint(id, patch)
}

export async function deleteMapPoint(id: string): Promise<void> {
  return socialNative.deleteMapPoint(id)
}

export async function setMapPointReaction(
  id: string,
  reaction: MapPointReaction | null,
): Promise<void> {
  return socialNative.setMapPointReaction(id, reaction)
}

export async function setDirectionPoint(
  latitude: number | null,
  longitude: number | null,
): Promise<void> {
  return settingsNative.setDirectionPoint(latitude, longitude)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `recomputeNavigation`
 * @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `recomputeNavigation`
 */
export async function recomputeNavigation(): Promise<void> {
  return settingsNative.recomputeNavigation()
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `setNavigationProfile`
 * @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `setNavigationProfile`
 */
export async function setNavigationProfile(profile: NavigationProfile): Promise<void> {
  return settingsNative.setNavigationProfile(profile)
}

export async function getSettings(): Promise<AppSettings> {
  return settingsNative.getSettings()
}

/**
 * @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `refreshLegalPolicy`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `refreshLegalPolicy`
 */
export async function refreshLegalPolicy(): Promise<void> {
  return settingsNative.refreshLegalPolicy()
}

/**
 * @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `setLegalMode`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `setLegalMode`
 */
export async function setLegalMode(boardId: string, enabled: boolean): Promise<void> {
  return settingsNative.setLegalMode(boardId, enabled)
}

export async function updateSetting(
  key: string,
  value: number | boolean | string | string[] | Record<string, unknown> | null,
): Promise<void> {
  return settingsNative.updateSetting(key, value)
}

export async function setCompanionPresenceEnabled(enabled: boolean): Promise<void> {
  return accessoriesNative.setCompanionPresenceEnabled(enabled)
}

export async function getCompanionPresenceBoards(): Promise<CompanionPresenceBoard[]> {
  return accessoriesNative.getCompanionPresenceBoards()
}

export async function addCompanionPresenceBoard(boardId: string): Promise<void> {
  return accessoriesNative.addCompanionPresenceBoard(boardId)
}

export async function removeCompanionPresenceBoard(boardId: string): Promise<void> {
  return accessoriesNative.removeCompanionPresenceBoard(boardId)
}

export function addDeviceListener(cb: (event: DeviceFoundEvent) => void): EventSubscription {
  if (SMOKE_FAKE_SCAN) {
    return smokeFakeScan.addDeviceListener(cb)
  }

  return coreNative.addListener('onDevice', cb)
}

export function addDeviceLostListener(cb: (event: DeviceLostEvent) => void): EventSubscription {
  if (SMOKE_FAKE_SCAN) return { remove() {} }
  return coreNative.addListener('onDeviceLost', cb)
}

export function addExternalBatteryDeviceListener(
  cb: (event: ExternalBatteryDeviceEvent) => void,
): EventSubscription {
  return accessoriesNative.addListener('onExternalBatteryDevice', cb)
}

export function addExternalBatteryScanErrorListener(
  cb: (event: ExternalBatteryScanErrorEvent) => void,
): EventSubscription {
  return accessoriesNative.addListener('onExternalBatteryScanError', cb)
}

export function addExternalBatteryStateListener(
  cb: (event: ExternalBatteryStateEvent) => void,
): EventSubscription {
  return accessoriesNative.addListener('onExternalBatteryState', cb)
}

export function addAccessoryDeviceListener(
  cb: (event: AccessoryDeviceEvent) => void,
): EventSubscription {
  return accessoriesNative.addListener('onAccessoryDevice', cb)
}

export function addAccessoryScanErrorListener(
  cb: (event: AccessoryScanErrorEvent) => void,
): EventSubscription {
  return accessoriesNative.addListener('onAccessoryScanError', cb)
}

export function addAccessoryStateListener(
  cb: (event: AccessoryStateEvent) => void,
): EventSubscription {
  return accessoriesNative.addListener('onAccessoryState', cb)
}

export function addAccessoryReadingListener(
  cb: (event: AccessoryReadingEvent) => void,
): EventSubscription {
  return accessoriesNative.addListener('onAccessoryReading', cb)
}

export function addErrorListener(cb: (event: ErrorEvent) => void): EventSubscription {
  return coreNative.addListener('onError', cb)
}

export function addAppDataChangedListener(
  cb: (event: AppDataChangedEvent) => void,
): EventSubscription {
  return coreNative.addListener('onAppDataChanged', cb)
}

export function addVescFaultsListener(cb: (event: VescFaultsEvent) => void): EventSubscription {
  return historyNative.addListener('onVescFaults', cb)
}

export function addBoardWarningsListener(
  cb: (event: BoardWarningsEvent) => void,
): EventSubscription {
  return historyNative.addListener('onBoardWarnings', cb)
}

export function addBoardConfigValuesListener(
  cb: (event: BoardConfigValuesEvent) => void,
): EventSubscription {
  return configNative.addListener('onBoardConfigValues', cb)
}
export function addMotorConfigValuesListener(
  cb: (event: MotorConfigValuesEvent) => void,
): EventSubscription {
  return configNative.addListener('onMotorConfigValues', cb)
}
export function addBoardConfigChangeNoticeListener(
  cb: (event: BoardConfigChangeNoticeEvent) => void,
): EventSubscription {
  return configNative.addListener('onBoardConfigChangeNotice', cb)
}

export function addBoardLightsListener(cb: (event: BoardLightsEvent) => void): EventSubscription {
  return configNative.addListener('onBoardLights', cb)
}

export function addAppStatusListener(cb: (event: AppStatusEvent) => void): EventSubscription {
  return settingsNative.addListener('onAppStatus', cb)
}

export function addBreakersListener(cb: (event: BreakersEvent) => void): EventSubscription {
  return settingsNative.addListener('onBreakers', cb)
}

export function addServiceConfigListener(
  cb: (event: ServiceConfigEvent) => void,
): EventSubscription {
  return settingsNative.addListener('onServiceConfig', cb)
}

export function addLegalPoliciesListener(
  cb: (document: LegalPolicyDocument) => void,
): EventSubscription {
  return settingsNative.addListener('onLegalPolicies', (event) =>
    cb(JSON.parse(event.json) as LegalPolicyDocument),
  )
}

export function addWeatherListener(cb: (event: WeatherEvent) => void): EventSubscription {
  return settingsNative.addListener('onWeather', cb)
}

export function addNavigationListener(cb: (event: NavigationEvent) => void): EventSubscription {
  return settingsNative.addListener('onNavigation', cb)
}

export function addRouteProgressListener(
  cb: (event: RouteProgressEvent) => void,
): EventSubscription {
  return settingsNative.addListener('onRouteProgress', cb)
}

export function addLiveStateListener(cb: (event: LiveStateEvent) => void): EventSubscription {
  return coreNative.addListener('onLiveState', cb)
}

export function addLiveTickListener(cb: (event: TelemetryEvent) => void): EventSubscription {
  return coreNative.addListener('onLiveTick', cb)
}

export function addLiveSeriesListener(cb: (event: LiveSeriesEvent) => void): EventSubscription {
  return coreNative.addListener('onLiveSeries', cb)
}

export function addFocusedSeriesListener(
  cb: (event: FocusedSeriesEvent) => void,
): EventSubscription {
  return coreNative.addListener('onFocusedSeries', cb)
}

export function addBmsListener(cb: (event: BmsEvent) => void): EventSubscription {
  return coreNative.addListener('onBms', cb)
}

export function addBmsSeriesListener(cb: (event: BmsSeriesUpdate) => void): EventSubscription {
  return coreNative.addListener('onBmsSeries', (event) => {
    cb({
      mode: event.mode,
      generation: event.generation,
      windowMs: event.windowMs,
      frames: decodeBmsSeriesFrames(event),
    })
  })
}

export function addLocationListener(cb: (event: LocationEvent) => void): EventSubscription {
  return coreNative.addListener('onLocation', cb)
}

export function addVirtualHeadingListener(
  cb: (event: VirtualHeadingEvent) => void,
): EventSubscription {
  return coreNative.addListener('onVirtualHeading', cb)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `setWatchRouteSpanM`
 * @parity /modules/vescape-core/ios/VescapeCoreModule.swift `setWatchRouteSpanM`
 */
export function setWatchRouteSpanM(spanM: number | null): void {
  coreNative.setWatchRouteSpanM(spanM)
}

export function addMaintenanceStateListener(
  cb: (event: MaintenanceState) => void,
): EventSubscription {
  return historyNative.addListener('onMaintenanceState', cb)
}

export function addSyncStatusListener(cb: (event: SyncStatusSnapshot) => void): EventSubscription {
  return syncNative.addListener('onSyncStatusChange', cb)
}

export function addBoardProbeProgressListener(
  cb: (event: BoardProbeProgressEvent) => void,
): EventSubscription {
  return coreNative.addListener('onBoardProbeProgress', cb)
}

export function addRideTogetherConnectionListener(
  cb: (event: RideTogetherConnectionEvent) => void,
): EventSubscription {
  return socialNative.addListener('onRideTogetherConnection', cb)
}

export function addRideTogetherErrorListener(
  cb: (event: RideTogetherErrorEvent) => void,
): EventSubscription {
  return socialNative.addListener('onRideTogetherError', cb)
}

export function addRideTogetherSignalAvailabilityListener(
  cb: (event: RideTogetherSignalAvailability) => void,
): EventSubscription {
  return socialNative.addListener('onRideTogetherSignalAvailability', cb)
}

export function addPublicRideStatusListener(
  cb: (event: PublicRideStatus) => void,
): EventSubscription {
  return socialNative.addListener('onPublicRideStatus', cb)
}

export function addPublicRidersListener(cb: (event: PublicRidersEvent) => void): EventSubscription {
  return socialNative.addListener('onPublicRiders', cb)
}

export function addPublicPinsListener(cb: (event: PublicPinsEvent) => void): EventSubscription {
  return socialNative.addListener('onPublicPins', cb)
}

export function addRecentRidersListener(cb: (event: RecentRidersEvent) => void): EventSubscription {
  return socialNative.addListener('onRecentRiders', cb)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeAccessoriesModule.kt `saveBrakeLightSettings`
 * @parity /modules/vescape-core/ios/VescapeAccessoriesModule.swift `saveBrakeLightSettings`
 */
export function saveBrakeLightSettings(
  accessoryId: string,
  capabilityId: string,
  settings: BrakeLightSettings,
): Promise<boolean> {
  return accessoriesNative.saveBrakeLightSettings(
    accessoryId,
    capabilityId,
    settings.sensitivity,
    settings.parked,
  )
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeAccessoriesModule.kt `setAccessoryCapabilityEnabled`
 * @parity /modules/vescape-core/ios/VescapeAccessoriesModule.swift `setAccessoryCapabilityEnabled`
 */
export function setAccessoryCapabilityEnabled(
  accessoryId: string,
  capabilityId: string,
  enabled: boolean,
): Promise<boolean> {
  return accessoriesNative.setAccessoryCapabilityEnabled(accessoryId, capabilityId, enabled)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeAccessoriesModule.kt `setAccessorySamplingRate`
 * @parity /modules/vescape-core/ios/VescapeAccessoriesModule.swift `setAccessorySamplingRate`
 */
export function setAccessorySamplingRate(
  accessoryId: string,
  capabilityId: string,
  rateHz: number,
): Promise<boolean> {
  return accessoriesNative.setAccessorySamplingRate(accessoryId, capabilityId, rateHz)
}
/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeAccessoriesModule.kt `setBrakeLightPreview`
 * @parity /modules/vescape-core/ios/VescapeAccessoriesModule.swift `setBrakeLightPreview`
 */
export function setBrakeLightPreview(
  accessoryId: string,
  capabilityId: string,
  mode: BrakeLightMode | null,
): Promise<boolean> {
  return accessoriesNative.setBrakeLightPreview(accessoryId, capabilityId, mode)
}
