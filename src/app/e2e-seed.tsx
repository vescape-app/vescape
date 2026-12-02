import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { File, Paths } from 'expo-file-system'
import { useLocalSearchParams, useRouter } from 'expo-router'
import {
  clearTelemetryHistory,
  deletePrivacyZone,
  getPrivacyZones,
  restoreDatabase,
  stopBoard,
  updateSetting,
  upsertBoard,
  upsertPrivacyZone,
} from 'vescape-core'

import { useBoardStore } from '@/modules/board/store/boardStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'

const E2E_VIRTUAL_BLE_ID = 'vb:e2e-vesc-board'
const E2E_FIXTURE_URL = process.env.EXPO_PUBLIC_E2E_FIXTURE_URL?.trim() || null

async function seedFlow(flow: string): Promise<void> {
  if (!__DEV__) return
  await stopBoard()

  if (flow === 'connect-board') {
    const boardId = 'e2e-board-1'
    await upsertBoard({
      id: boardId,
      name: 'E2E Board',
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
    await updateSetting('selectedBoardId', boardId)
    await updateSetting('autoConnect', false)
    await clearTelemetryHistory()
  } else if (flow === 'privacy-zones') {
    const boardId = 'e2e-board-privacy'
    await upsertBoard({
      id: boardId,
      name: 'E2E Privacy Board',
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
    await updateSetting('selectedBoardId', boardId)
    await updateSetting('autoConnect', false)
    for (const existing of await getPrivacyZones()) {
      await deletePrivacyZone(existing.id)
    }
    const now = Date.now()
    await upsertPrivacyZone({
      id: 'e2e-office',
      preset: 'custom',
      name: 'Office',
      enabled: false,
      centerLatitude: 54.0,
      centerLongitude: 15.0,
      radiusMeters: 500,
      createdAt: now,
      updatedAt: now,
    })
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
  const { flow } = useLocalSearchParams<{ flow: string }>()
  const router = useRouter()
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        if (flow) {
          await seedFlow(flow)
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
  }, [flow, router])

  if (!errorMessage) return null
  return (
    <View testID="e2e-seed-error">
      <Text>E2E seed failed: {errorMessage}</Text>
    </View>
  )
}
