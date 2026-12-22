import type { TrioIcons } from '@/components/base/IconTrio'
import { PageScrollView } from '@/components/base/PageScrollView'
import { useState } from 'react'
import { Alert, Linking, Platform, StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import {
  BluetoothConnectedIcon,
  ClockCountdownIcon,
  PowerIcon,
  RecordIcon,
} from 'phosphor-react-native'
import { useShallow } from 'zustand/react/shallow'

import { theme } from '@/constants/theme'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { Switch } from '@/components/controls/Switch'
import { Stepper } from '@/components/forms/Stepper'
import { IconHero } from '@/components/settings/IconHero'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { ConfirmModal } from '@/components/modals/ConfirmModal'
import { useBleStore } from '@/modules/board/store/bleStore'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import { AutoStartCard } from '@/modules/settings/components/AutoStartCard'
import { companionErrorMessage } from '@/modules/settings/lib/companionErrors'
import {
  ensureBackgroundLocation,
  hasBackgroundLocation,
} from '@/modules/settings/hooks/usePermissions'

const alertCompanionError = (error: unknown, fallback: string) => {
  const message = companionErrorMessage(error, fallback)
  if (message) Alert.alert('Auto start app', message)
}

const AUTOMATION_ICONS: TrioIcons = [
  { icon: RecordIcon, accent: 'red' },
  { icon: BluetoothConnectedIcon, accent: 'sky' },
  { icon: PowerIcon, accent: 'orange' },
]

export default function AutomationSettingsScreen() {
  const {
    autoConnect,
    autoRecording,
    companionPresenceEnabled,
    companionPresenceBoards,
    companionPresenceCooldownMinutes,
    autoCloseEnabled,
    autoCloseDelayMinutes,
    set,
    setCompanionPresence,
    addCompanionBoard,
    removeCompanionBoard,
  } = useSettingsStore(
    useShallow((s) => ({
      autoConnect: s.autoConnect,
      autoRecording: s.autoRecording,
      companionPresenceEnabled: s.companionPresenceEnabled,
      companionPresenceBoards: s.companionPresenceBoards,
      companionPresenceCooldownMinutes: s.companionPresenceCooldownMinutes,
      autoCloseEnabled: s.autoCloseEnabled,
      autoCloseDelayMinutes: s.autoCloseDelayMinutes,
      set: s.set,
      setCompanionPresence: s.setCompanionPresence,
      addCompanionBoard: s.addCompanionBoard,
      removeCompanionBoard: s.removeCompanionBoard,
    })),
  )
  const boards = useBoardStore((s) => s.boards)
  const linkedBoards = boards
    .filter((board) => board.link)
    .map((board) => ({ id: board.id, name: board.name, bleId: board.link!.bleId }))

  const connectedBoardId = useBleStore((s) => (s.status === 'idle' ? null : s.selectedBoardId))

  const [bgLocationPrompt, setBgLocationPrompt] = useState(false)
  const [disconnectPrompt, setDisconnectPrompt] = useState(false)
  const [pendingBoardId, setPendingBoardId] = useState<string | null>(null)
  const [busyBoardId, setBusyBoardId] = useState<string | null>(null)
  const [masterBusy, setMasterBusy] = useState(false)

  const onCompanionToggle = async (enabled: boolean) => {
    setMasterBusy(true)
    try {
      await setCompanionPresence(enabled)
    } catch (error) {
      console.warn('Companion presence toggle failed', error)
      alertCompanionError(error, 'Could not change auto start')
    } finally {
      setMasterBusy(false)
    }
  }

  const enableCompanion = async (boardId: string) => {
    setBusyBoardId(boardId)
    try {
      await addCompanionBoard(boardId)
    } catch (error) {
      console.warn('Companion presence toggle failed', error)
      alertCompanionError(error, 'Could not enable auto start')
    } finally {
      setBusyBoardId(null)
      setPendingBoardId(null)
    }
  }

  const continueEnable = async (boardId: string) => {
    if (await hasBackgroundLocation()) {
      void enableCompanion(boardId)
    } else {
      setPendingBoardId(boardId)
      setBgLocationPrompt(true)
    }
  }

  const onAddCompanionBoard = async (boardId: string) => {
    if (boardId === connectedBoardId) {
      setPendingBoardId(boardId)
      setDisconnectPrompt(true)
      return
    }
    await continueEnable(boardId)
  }

  const onRemoveCompanionBoard = async (boardId: string) => {
    setBusyBoardId(boardId)
    try {
      await removeCompanionBoard(boardId)
    } catch (error) {
      console.warn('Companion presence removal failed', error)
      alertCompanionError(error, 'Could not turn this board off')
    } finally {
      setBusyBoardId(null)
    }
  }

  const onBgLocationConfirm = async () => {
    setBgLocationPrompt(false)
    if ((await ensureBackgroundLocation()) && pendingBoardId) {
      void enableCompanion(pendingBoardId)
    } else {
      setPendingBoardId(null)
      Linking.openSettings()
    }
  }

  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icons={AUTOMATION_ICONS}
          description="Choose how the app wakes up, connects to your board, and reacts when the board connects."
        />

        {Platform.OS === 'android' ? (
          <AutoStartCard
            enabled={companionPresenceEnabled}
            boards={linkedBoards}
            armedBoardIds={companionPresenceBoards.map((board) => board.boardId)}
            cooldownMinutes={companionPresenceCooldownMinutes}
            busyBoardId={busyBoardId}
            masterBusy={masterBusy}
            onToggle={(enabled) => void onCompanionToggle(enabled)}
            onEnableBoard={(boardId) => void onAddCompanionBoard(boardId)}
            onDisableBoard={(boardId) => void onRemoveCompanionBoard(boardId)}
            onCooldownChange={(minutes) => {
              if (minutes !== companionPresenceCooldownMinutes) {
                void set('companionPresenceCooldownMinutes', minutes)
              }
            }}
          />
        ) : null}

        <SettingsSectionTitle>Connection</SettingsSectionTitle>
        <SettingsCard>
          <SettingsRow
            focusId="auto-connect"
            icon={BluetoothConnectedIcon}
            iconColor={theme.settingsIcon.automation}
            label="Auto connect"
            hint={
              companionPresenceEnabled
                ? 'Required by Auto start app'
                : 'Connect to your board when the app opens'
            }
            right={
              <Switch
                value={autoConnect}
                disabled={companionPresenceEnabled}
                onValueChange={(v) => void set('autoConnect', v)}
              />
            }
          />
          <SettingsRow
            focusId="auto-recording"
            icon={RecordIcon}
            iconWeight="fill"
            iconColor={theme.status.error.color}
            label="Auto recording"
            hint="Start recording when board connects"
            right={
              <Switch value={autoRecording} onValueChange={(v) => void set('autoRecording', v)} />
            }
          />
        </SettingsCard>

        {Platform.OS === 'android' ? (
          <>
            <SettingsSectionTitle>Shutdown</SettingsSectionTitle>
            <SettingsCard>
              <SettingsRow
                focusId="auto-close"
                icon={PowerIcon}
                iconColor={theme.palette.orange.color}
                label="Auto close app"
                hint="Close the app when the board stays disconnected"
                right={
                  <Switch
                    value={autoCloseEnabled}
                    onValueChange={(v) => void set('autoCloseEnabled', v)}
                  />
                }
              />
              {autoCloseEnabled ? (
                <SettingsRow
                  focusId="auto-close-delay"
                  icon={ClockCountdownIcon}
                  iconColor={theme.palette.orange.color}
                  label="Close after"
                  hint="Time without a board connection before the app closes itself"
                  right={
                    <Stepper
                      value={autoCloseDelayMinutes}
                      unit="min"
                      min={1}
                      max={480}
                      step={(v, dir) =>
                        dir === 1
                          ? v < 5
                            ? 1
                            : v < 20
                              ? 5
                              : v < 60
                                ? 10
                                : 30
                          : v <= 5
                            ? 1
                            : v <= 20
                              ? 5
                              : v <= 60
                                ? 10
                                : 30
                      }
                      onChange={(nextValue) => {
                        const clampedValue = Math.min(480, Math.max(1, nextValue))
                        if (clampedValue !== autoCloseDelayMinutes) {
                          void set('autoCloseDelayMinutes', clampedValue)
                        }
                      }}
                    />
                  }
                />
              ) : null}
            </SettingsCard>
          </>
        ) : null}
      </PageScrollView>
      <ConfirmModal
        visible={disconnectPrompt}
        title="Board will disconnect"
        message={
          'Android pairs with a board by scanning for it, which only works while nothing is ' +
          'connected. Your board disconnects for a moment, then reconnects once auto start is set up.'
        }
        confirmLabel="Continue"
        cancelLabel="Not now"
        onConfirm={() => {
          setDisconnectPrompt(false)
          if (pendingBoardId) void continueEnable(pendingBoardId)
        }}
        onCancel={() => {
          setDisconnectPrompt(false)
          setPendingBoardId(null)
        }}
      />
      <ConfirmModal
        visible={bgLocationPrompt}
        title="Allow location all the time"
        message={
          'Auto start wakes the app and records your ride while the phone is in your pocket. ' +
          'Android only sends GPS to a background-started app when location is set to “Allow all ' +
          'the time”. Without it, these rides have no GPS track.'
        }
        confirmLabel="Continue"
        cancelLabel="Not now"
        onConfirm={onBgLocationConfirm}
        onCancel={() => setBgLocationPrompt(false)}
      />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.neutral.bg,
  },
  content: {
    padding: 16,
    gap: 8,
  },
})
