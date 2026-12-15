import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { File, Paths } from 'expo-file-system'
import { useLocalSearchParams, useRouter } from 'expo-router'
import {
  backupDatabase,
  clearTelemetryHistory,
  createFavorite,
  createProfile,
  deleteBoard,
  deletePrivacyZone,
  deleteRides,
  getPrivacyZones,
  provisionDeviceCredential,
  restoreDatabase,
  stopBoard,
  triggerSync,
  updateSetting,
  upsertBoard,
  upsertPrivacyZone,
} from 'vescape-core'

import { SERVER_URL } from '@/config/server'

import { useBoardStore } from '@/modules/board/store/boardStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'

const E2E_VIRTUAL_BLE_ID = 'vb:e2e-vesc-board'
const E2E_FIXTURE_URL = process.env.EXPO_PUBLIC_E2E_FIXTURE_URL?.trim() || null

type SeedParams = Record<string, string | undefined>

const upsertE2eBoard = (id: string, name: string) =>
  upsertBoard({
    id,
    name,
    description: 'Seeded by Maestro',
    createdAt: Date.now(),
    batteryConfig: {
      mode: 'preset',
      cellPresetId: 'molicel:21700:p50b',
      seriesCount: 21,
      parallelCount: 2,
    },
    link: {
      linkVersion: 4,
      bleId: E2E_VIRTUAL_BLE_ID,
      transport: 'direct',
      hasBms: false,
    },
  })

const upsertDisabledZone = (id: string, name: string) => {
  const now = Date.now()
  return upsertPrivacyZone({
    id,
    preset: 'custom',
    name,
    enabled: false,
    centerLatitude: 54.0,
    centerLongitude: 15.0,
    radiusMeters: 500,
    createdAt: now,
    updatedAt: now,
  })
}

function required(params: SeedParams, key: string): string {
  const value = params[key]
  if (!value) throw new Error(`e2e-seed ${params.flow} requires ${key}`)
  return value
}

const requiredMs = (params: SeedParams, key: string) => {
  const value = Number(required(params, key))
  if (!Number.isSafeInteger(value)) throw new Error(`e2e-seed ${key} must be epoch ms`)
  return value
}

async function seedSync(flow: string, params: SeedParams): Promise<void> {
  if (flow === 'sync-entities') {
    const boardId = required(params, 'board')
    await upsertE2eBoard(boardId, 'E2E Sync Board')
    await updateSetting('selectedBoardId', boardId)
    await updateSetting('autoConnect', false)
    await updateSetting('autoRecording', true)
    await updateSetting('rideSplitGapMinutes', 1)
    await updateSetting('distanceUnit', 'mi')
    await createProfile(boardId, required(params, 'tune'), 'mountains', 'green', {}, '1.1.0')
    await upsertDisabledZone(required(params, 'zone'), 'E2E Sync Zone')
  } else if (flow === 'sync-zone') {
    await upsertDisabledZone(required(params, 'zone'), required(params, 'name'))
  } else if (flow === 'sync-favorite-delete') {
    const boardId = required(params, 'board')
    const favoriteStartMs = requiredMs(params, 'favoriteStart')
    await createFavorite({
      startMs: favoriteStartMs,
      endMs: requiredMs(params, 'favoriteEnd'),
      boardId,
      name: 'E2E Sync Favorite',
    })
    await deleteRides({
      rides: [{ fromMs: requiredMs(params, 'from'), toMs: requiredMs(params, 'to'), boardId }],
    })
  } else if (flow === 'sync-delete-board') {
    await deleteBoard(required(params, 'board'))
  } else if (flow === 'sync-restore') {
    await restoreDatabase((await backupDatabase()).uri)
  } else if (flow === 'sync-account') {
    await provisionDeviceCredential(
      SERVER_URL,
      required(params, 'token'),
      required(params, 'account'),
    )
  } else if (flow !== 'sync-now') {
    throw new Error(`Unknown e2e-seed flow ${flow}`)
  }
  await triggerSync()
}

async function seedFlow(flow: string, params: SeedParams): Promise<void> {
  if (!__DEV__) return
  await stopBoard()

  if (flow.startsWith('sync-')) {
    await seedSync(flow, params)
  } else if (flow === 'connect-board') {
    const boardId = 'e2e-board-1'
    await upsertE2eBoard(boardId, 'E2E Board')
    await updateSetting('selectedBoardId', boardId)
    await updateSetting('autoConnect', false)
    await clearTelemetryHistory()
  } else if (flow === 'privacy-zones') {
    const boardId = 'e2e-board-privacy'
    await upsertE2eBoard(boardId, 'E2E Privacy Board')
    await updateSetting('selectedBoardId', boardId)
    await updateSetting('autoConnect', false)
    for (const existing of await getPrivacyZones()) {
      await deletePrivacyZone(existing.id)
    }
    await upsertDisabledZone('e2e-office', 'Office')
  } else if (flow === 'history') {
    if (!E2E_FIXTURE_URL) {
      throw new Error('EXPO_PUBLIC_E2E_FIXTURE_URL is required for history E2E seeding')
    }
    const target = new File(Paths.cache, 'e2e-fixture-db.zip')
    if (target.exists) target.delete()
    const downloaded = await File.downloadFileAsync(E2E_FIXTURE_URL, target)
    await restoreDatabase(downloaded.uri)
    await updateSetting('autoConnect', false)
  }

  await Promise.all([useBoardStore.getState().load(), useSettingsStore.getState().load()])
}

export default function E2ESeedScreen() {
  const [params] = useState<SeedParams>(useLocalSearchParams<Record<string, string>>())
  const flow = params.flow
  const router = useRouter()
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        if (flow) {
          await seedFlow(flow, params)
        }
        if (active) router.replace('/')
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        console.error('[e2e-seed] failed', error)
        if (active) setErrorMessage(message)
      }
    })()
    return () => {
      active = false
    }
  }, [flow, params, router])

  if (!errorMessage) return null
  return (
    <View testID="e2e-seed-error">
      <Text>E2E seed failed: {errorMessage}</Text>
    </View>
  )
}
