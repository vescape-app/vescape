import * as Sentry from '@sentry/react-native'
import Constants from 'expo-constants'
import { File } from 'expo-file-system'
import * as Updates from 'expo-updates'
import { PermissionsAndroid, Platform, type Permission } from 'react-native'
import {
  exportDebugRecording,
  exportRideCsv,
  getAlertPresets,
  getAlertRules,
  getBoardConfigRevisions,
  getBoards,
  getBoardWarnings,
  getCompanionPresenceBoards,
  getDeviceCredentialState,
  getDiagnosticEvents,
  getDiagnosticStats,
  getHistoryRange,
  getLastKnownBoardConfigValues,
  getLastKnownMotorConfigValues,
  getMaintenanceState,
  getSettings,
  getSyncStatus,
  getTuneProfiles,
  getVescFaults,
  type DebugRecording,
  type RideHistorySession,
} from 'vescape-core'

import type { BundleSources, RideBundleEntry } from '@/screens/report-problem/problemReportBundle'
import type { PreparedAttachment } from '@/screens/report-problem/sendProblemReport'

export const appVersion = Constants.expoConfig?.version ?? null

const appBuild = () => {
  const config = Constants.expoConfig
  const build = Platform.OS === 'ios' ? config?.ios?.buildNumber : config?.android?.versionCode
  return build == null ? null : String(build)
}

function resolvedLocale(): Intl.ResolvedDateTimeFormatOptions | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions()
  } catch {
    return null
  }
}

async function androidPermissions(): Promise<Record<string, boolean> | null> {
  if (Platform.OS !== 'android') return null
  const permissions: Record<string, Permission | undefined> = {
    bluetoothScan: PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
    bluetoothConnect: PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
    fineLocation: PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
    backgroundLocation: PermissionsAndroid.PERMISSIONS.ACCESS_BACKGROUND_LOCATION,
    notifications: PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
  }
  const entries = await Promise.all(
    Object.entries(permissions).map(async ([name, permission]) => [
      name,
      permission ? await PermissionsAndroid.check(permission) : false,
    ]),
  )
  return Object.fromEntries(entries)
}

export const bundleSources: BundleSources = {
  device: () => {
    const resolved = resolvedLocale()
    return {
      appVersion,
      appBuild: appBuild(),
      updateId: Updates.updateId,
      updateChannel: Updates.channel,
      platform: Platform.OS,
      osVersion: String(Platform.Version),
      locale: resolved?.locale ?? null,
      timeZone: resolved?.timeZone ?? null,
    }
  },
  diagnosticStats: getDiagnosticStats,
  maintenance: getMaintenanceState,
  syncStatus: getSyncStatus,
  accountId: () => getDeviceCredentialState().accountId,
  permissions: androidPermissions,
  companionPresenceBoards: getCompanionPresenceBoards,
  lastSentryEventId: () => Sentry.lastEventId() ?? null,
  settings: getSettings,
  diagnosticEvents: (limit) => getDiagnosticEvents({ limit }),
  boards: getBoards,
  alertRules: getAlertRules,
  alertPresets: getAlertPresets,
  boardConfigValues: getLastKnownBoardConfigValues,
  motorConfigValues: getLastKnownMotorConfigValues,
  boardConfigRevisions: getBoardConfigRevisions,
  tuneProfiles: (boardId) => getTuneProfiles(boardId),
  boardWarnings: getBoardWarnings,
  vescFaults: getVescFaults,
}

export function fileBytes(uri: string): number {
  try {
    return new File(uri).info().size ?? 0
  } catch {
    return 0
  }
}

export function pickedFileBytes(uri: string, reported: number | null | undefined): number {
  const onDisk = fileBytes(uri)
  if (onDisk > 0) return onDisk
  return reported != null && Number.isInteger(reported) && reported > 0 ? reported : 0
}

export function discardExport(uri: string) {
  try {
    const file = new File(uri)
    if (file.exists) file.delete()
  } catch {
    return
  }
}

const lastSegment = (uri: string) => decodeURIComponent(uri.split(/[\\/]/).pop() ?? 'file')

export interface ExportedRide {
  attachment: PreparedAttachment
  entry: RideBundleEntry
}

export async function exportRideAttachment(
  ride: RideHistorySession,
  label: string,
): Promise<ExportedRide> {
  const range = { fromMs: ride.startAtMs, toMs: ride.endAtMs, boardId: ride.boardId ?? undefined }
  const history = await getHistoryRange({ ...range, limit: 1 })
  const file = await exportRideCsv(range)
  const filename = lastSegment(file.uri)
  return {
    attachment: {
      key: `ride:${ride.id}`,
      kind: 'ride_export',
      label,
      uri: file.uri,
      filename,
      contentType: file.mimeType,
      bytes: fileBytes(file.uri),
    },
    entry: { ride, markers: history.markers, exclusions: history.exclusions, filename },
  }
}

export async function exportRecordingAttachment(
  recording: DebugRecording,
  label: string,
): Promise<PreparedAttachment> {
  const file = await exportDebugRecording(recording.name)
  return {
    key: `recording:${recording.name}`,
    kind: 'debug_recording',
    label,
    uri: file.uri,
    filename: file.name,
    contentType: 'application/x-ndjson',
    bytes: fileBytes(file.uri),
  }
}
