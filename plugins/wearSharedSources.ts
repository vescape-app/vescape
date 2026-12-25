import { cpSync, mkdirSync } from 'node:fs'
import path from 'node:path'

const sourceRoot = 'modules/vescape-core/android/src/main/java'
const packageRoot = 'expo/modules/vescapecore'
const sources = [
  'alerts/AlertSoundString.kt',
  'connection/ScanBudget.kt',
  'protocol/VescGattClient.kt',
  'reconnect/ReconnectBlePort.kt',
  'reconnect/ReconnectBleScanner.kt',
  'reconnect/ReconnectScheduler.kt',
  'runtime/HandlerScheduler.kt',
  'service/SessionLogTag.kt',
  'telemetry/UnitPresentation.kt',
  'telemetry/TelemetryLevel.kt',
  'watch/RideTogetherFrame.kt',
  'watch/RideNoticeFrame.kt',
  'watch/WatchLightsRelay.kt',
  'watch/WatchTrail.kt',
  'watch/WatchMapTile.kt',
  'watch/WatchRouteStatus.kt',
  'watch/WatchFrame.kt',
  'watch/WatchRoute.kt',
] as const

const alertPack = 'shared/alerts/packs/effects-arc'
const alertClips = [
  'severity.warning.m4a',
  'severity.critical.m4a',
  'geiger.soft.m4a',
  'geiger.mid.m4a',
  'geiger.hard.m4a',
] as const

export const wearAlertClips = alertClips.map((clip) => `${alertPack}/${clip}`)

export const wearSharedSources = sources.map((source) => `${sourceRoot}/${packageRoot}/${source}`)

export function copyWearSharedSources(projectRoot: string, wearRoot: string) {
  for (const source of wearSharedSources) {
    const target = path.join(wearRoot, 'src/main/java', path.relative(sourceRoot, source))
    mkdirSync(path.dirname(target), { recursive: true })
    cpSync(path.join(projectRoot, source), target)
  }
}

export function copyWearAlertClips(projectRoot: string, wearRoot: string) {
  const target = path.join(wearRoot, 'src/main/assets/alerts')
  mkdirSync(target, { recursive: true })
  for (const clip of wearAlertClips) {
    cpSync(path.join(projectRoot, clip), path.join(target, path.basename(clip)))
  }
}
