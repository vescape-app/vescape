import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useUser } from '@clerk/expo'
import { CloudArrowUpIcon, WifiHighIcon } from 'phosphor-react-native'
import { markSyncChoicePrompted, setSyncWifiOnly, triggerSync } from 'vescape-core'

import { Button } from '@/components/base/Button'
import { Text } from '@/components/base/Text'
import { FadeCardModal } from '@/components/modals/FadeCardModal'
import { theme } from '@/constants/theme'
import { e2eDeviceAccount } from '@/modules/profile/components/E2eDeviceAuthSync'
import { useDeviceAccountReady } from '@/modules/profile/hooks/useDeviceAccountReady'
import { shouldPromptSyncChoice, syncPendingSummaryText } from '@/modules/profile/lib/backupSlot'
import { useSyncStatusStore } from '@/modules/profile/store/syncStatusStore'

interface SyncChoiceModalViewProps {
  visible: boolean
  pendingRows: number
  pendingBytes: number
  busyChoice: 'any' | 'wifi' | null
  error?: string | null
  onBackUpNow: () => void
  onWifiOnly: () => void
}

export function SyncChoiceModalView({
  visible,
  pendingRows,
  pendingBytes,
  busyChoice,
  error,
  onBackUpNow,
  onWifiOnly,
}: SyncChoiceModalViewProps) {
  const busy = busyChoice !== null
  return (
    <FadeCardModal
      visible={visible}
      title="Back up your ride history?"
      titleIcon={CloudArrowUpIcon}
      titleIconColor={theme.settingsIcon.sync}
      showClose={false}
      dismissDisabled
      scrollable={false}
      footer={
        <View style={styles.actions}>
          <Button
            label="Back up now"
            icon={CloudArrowUpIcon}
            loading={busyChoice === 'any'}
            disabled={busy}
            onPress={onBackUpNow}
            testID="sync-choice-any-network"
          />
          <Button
            label="Over Wi-Fi only"
            icon={WifiHighIcon}
            variant="secondary"
            loading={busyChoice === 'wifi'}
            disabled={busy}
            onPress={onWifiOnly}
            testID="sync-choice-wifi-only"
          />
        </View>
      }
    >
      <Text style={styles.body}>
        Your rides, boards, and settings are ready to back up to your Vescape account. You can
        change this anytime in Settings → Sync.
      </Text>
      <Text style={styles.volume}>{syncPendingSummaryText(pendingRows, pendingBytes)}</Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </FadeCardModal>
  )
}

export function SyncChoiceModal() {
  const { isSignedIn } = useUser()
  const deviceReady = useDeviceAccountReady()
  const status = useSyncStatusStore((s) => s.status)
  const setStatus = useSyncStatusStore((s) => s.setStatus)
  const [busyChoice, setBusyChoice] = useState<'any' | 'wifi' | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const signedIn = Boolean(isSignedIn) || deviceReady
  const visible = !e2eDeviceAccount && !dismissed && shouldPromptSyncChoice(signedIn, status)

  const choose = async (wifiOnly: boolean) => {
    if (busyChoice !== null) return
    setBusyChoice(wifiOnly ? 'wifi' : 'any')
    setError(null)
    try {
      await setSyncWifiOnly(wifiOnly)
      const updated = await markSyncChoicePrompted()
      setStatus(updated)
      setDismissed(true)
      await triggerSync()
    } catch {
      setError('Could not save your backup choice. Please try again.')
    } finally {
      setBusyChoice(null)
    }
  }

  return (
    <SyncChoiceModalView
      visible={visible}
      pendingRows={status?.pendingRows ?? 0}
      pendingBytes={status?.pendingBytes ?? 0}
      busyChoice={busyChoice}
      error={error}
      onBackUpNow={() => void choose(false)}
      onWifiOnly={() => void choose(true)}
    />
  )
}

const styles = StyleSheet.create({
  body: {
    color: theme.neutral.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  volume: {
    color: theme.neutral.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  actions: {
    gap: 8,
  },
  error: {
    color: theme.status.error.text,
    fontSize: 12,
  },
})
