import { LayoutAnimation, Platform, UIManager, View } from 'react-native'
import { CheckIcon, ClockCountdownIcon, RocketLaunchIcon } from 'phosphor-react-native'

import { Text } from '@/components/base/Text'
import { Button } from '@/components/base/Button'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { Stepper } from '@/components/forms/Stepper'
import { theme } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true)
}

export interface AutoStartBoard {
  id: string
  name: string
  bleId: string
}

export interface AutoStartCardProps {
  enabled: boolean
  boards: AutoStartBoard[]
  armedBoardIds: string[]
  cooldownMinutes: number
  busyBoardId?: string | null
  masterBusy?: boolean
  onToggle: (enabled: boolean) => void
  onEnableBoard: (boardId: string) => void
  onDisableBoard: (boardId: string) => void
  onCooldownChange: (minutes: number) => void
}

const COOLDOWN_MAX_MINUTES = 480

const cooldownStep = (value: number, direction: 1 | -1) =>
  direction === 1 ? (value < 10 ? 5 : 15) : value <= 10 ? 5 : 15

export function AutoStartCard({
  enabled,
  boards,
  armedBoardIds,
  cooldownMinutes,
  busyBoardId = null,
  masterBusy = false,
  onToggle,
  onEnableBoard,
  onDisableBoard,
  onCooldownChange,
}: AutoStartCardProps) {
  const styles = useStyles()
  const armed = new Set(armedBoardIds)
  const noBoards = boards.length === 0
  const nothingArmed = enabled && armed.size === 0

  const hint = !enabled
    ? 'Open the app by itself when a board powers on'
    : noBoards
      ? 'Link a board first, nothing to detect yet'
      : nothingArmed
        ? 'No boards enabled, so nothing will start the app'
        : `Starts when ${boards
            .filter((board) => armed.has(board.id))
            .map((board) => board.name)
            .join(' or ')} powers on`

  const toggle = (next: boolean) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut)
    onToggle(next)
  }

  const setBoard = (boardId: string, next: boolean) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut)
    if (next) onEnableBoard(boardId)
    else onDisableBoard(boardId)
  }

  return (
    <>
      <SettingsSectionTitle>Wake up</SettingsSectionTitle>
      <SettingsCard>
        <SettingsRow
          focusId="auto-start"
          icon={RocketLaunchIcon}
          iconColor={
            !enabled
              ? theme.neutral.textSecondary
              : nothingArmed
                ? theme.palette.amber.color
                : theme.palette.green.color
          }
          label="Auto start app"
          hint={hint}
          control="switch"
          checked={enabled}
          disabled={masterBusy || (noBoards && !enabled)}
          onPress={() => toggle(!enabled)}
        />

        {enabled && !noBoards ? (
          <View style={styles.boardList}>
            {boards.map((board) => {
              const isArmed = armed.has(board.id)
              return (
                <View key={board.id} style={styles.boardRow}>
                  <View style={styles.boardText}>
                    <Text variant="label" tone={isArmed ? 'green' : 'primary'}>
                      {board.name}
                    </Text>
                    <Text variant="caption" tone="muted">
                      {board.bleId}
                    </Text>
                  </View>
                  <Button
                    label={isArmed ? 'Enabled' : 'Enable'}
                    icon={isArmed ? CheckIcon : undefined}
                    size="sm"
                    variant={isArmed ? 'success' : 'secondary'}
                    loading={busyBoardId === board.id}
                    disabled={busyBoardId != null && busyBoardId !== board.id}
                    onPress={() => setBoard(board.id, !isArmed)}
                  />
                </View>
              )
            })}
          </View>
        ) : null}

        {enabled ? (
          <SettingsRow
            focusId="auto-start-cooldown"
            icon={ClockCountdownIcon}
            iconColor={theme.palette.orange.color}
            label="Don’t restart for"
            hint="Quiet window after you close the app yourself"
            right={
              <Stepper
                value={cooldownMinutes}
                unit="min"
                min={0}
                max={COOLDOWN_MAX_MINUTES}
                step={cooldownStep}
                onChange={(next) =>
                  onCooldownChange(Math.min(COOLDOWN_MAX_MINUTES, Math.max(0, next)))
                }
              />
            }
          />
        ) : null}
      </SettingsCard>
    </>
  )
}

const useStyles = createThemedStyles((t) => ({
  boardList: {
    paddingHorizontal: theme.space.lg,
    paddingVertical: 6,
    gap: 2,
    backgroundColor: t.neutral.surface,
  },
  boardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space.md,
    paddingVertical: 10,
  },
  boardText: { flex: 1, gap: 2 },
}))
