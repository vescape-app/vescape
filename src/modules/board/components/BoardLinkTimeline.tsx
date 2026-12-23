import { Pressable, StyleSheet, View } from 'react-native'
import {
  ArrowsClockwiseIcon,
  BluetoothIcon,
  CheckIcon,
  CpuIcon,
  DeviceMobileIcon,
  GearSixIcon,
  LightningIcon,
  XIcon,
  type Icon,
} from 'phosphor-react-native'
import Animated, { FadeIn } from 'react-native-reanimated'
import type { BoardCandidate, BoardProbeProgressEvent } from 'vescape-core'

import { StepTimeline } from '@/components/base/StepTimeline'
import { Text } from '@/components/base/Text'
import { TransferRoute, type TransferTone } from '@/components/base/TransferRoute'
import { FLOATING_ACTION_CLEARANCE } from '@/components/controls/FloatingAction'
import { OnewheelIcon } from '@/components/icons/OnewheelIcon'
import { interaction, theme } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import type { BoardLinkPhase } from '@/modules/board/hooks/useBoardLink'
import {
  boardLinkStatus,
  boardLinkSteps,
  type BoardLinkState,
  type BoardLinkStepKey,
} from '@/modules/board/lib/boardLinkSteps'
import { formatCandidateTransport } from '@/modules/board/lib/boardTransport'

const MIN_TOP = 24
const LINK_HEIGHT = 414
const TIMELINE_FADE_MS = 160

export function centeredTop(screenHeight: number, contentHeight: number): number {
  return Math.max(MIN_TOP, (screenHeight - FLOATING_ACTION_CLEARANCE - contentHeight) / 2)
}

export function boardLinkTop(screenHeight: number): number {
  return centeredTop(screenHeight, LINK_HEIGHT)
}

const STEP_ICON: Record<BoardLinkStepKey, Icon> = {
  bluetooth: BluetoothIcon,
  controller: CpuIcon,
  firmware: LightningIcon,
  settings: GearSixIcon,
}

const LOOK: Record<'linked' | 'failed' | 'busy', { icon: Icon; tone: TransferTone }> = {
  linked: { icon: CheckIcon, tone: theme.palette.green },
  failed: { icon: XIcon, tone: theme.palette.red },
  busy: { icon: ArrowsClockwiseIcon, tone: theme.palette.sky },
}

interface Props {
  phase: BoardLinkPhase
  progress: BoardProbeProgressEvent | null
  candidates: BoardCandidate[]
  selected: BoardCandidate | null
  linked: boolean
  onSelect?: (candidate: BoardCandidate) => void
  deviceLabel: string
  failureNote?: string
  testIDPrefix: string
}

export function BoardLinkTimeline({
  phase,
  progress,
  candidates,
  selected,
  linked,
  onSelect,
  deviceLabel,
  failureNote,
  testIDPrefix,
}: Props) {
  const link: BoardLinkState = { phase, progress, candidate: selected, linked }
  const failed = phase === 'failed'
  const { icon, tone } = LOOK[linked ? 'linked' : failed ? 'failed' : 'busy']
  const steps = boardLinkSteps(link).map((step) => ({
    ...step,
    icon: STEP_ICON[step.key],
    content:
      step.key === 'controller' && candidates.length > 1 && onSelect ? (
        <ControllerPicker
          candidates={candidates}
          selected={selected}
          onSelect={onSelect}
          testIDPrefix={testIDPrefix}
        />
      ) : undefined,
  }))

  return (
    <View style={styles.container} testID={testIDPrefix}>
      <TransferRoute
        from={DeviceMobileIcon}
        to={OnewheelIcon}
        toSize={40}
        icon={icon}
        tone={tone}
        link={linked ? 'connected' : failed ? 'broken' : 'checking'}
        status={boardLinkStatus(link)}
        detail={deviceLabel}
        toLit={!failed}
      />
      <Animated.View entering={FadeIn.duration(TIMELINE_FADE_MS)}>
        <StepTimeline steps={steps} />
      </Animated.View>
      {failed && failureNote ? <Text style={styles.failureNote}>{failureNote}</Text> : null}
    </View>
  )
}

function ControllerPicker({
  candidates,
  selected,
  onSelect,
  testIDPrefix,
}: {
  candidates: BoardCandidate[]
  selected: BoardCandidate | null
  onSelect: (candidate: BoardCandidate) => void
  testIDPrefix: string
}) {
  const neutral = useResolvedNeutralColors()
  return (
    <View style={styles.picker} accessibilityRole="radiogroup">
      {candidates.map((candidate) => {
        const checked = candidate.transport === selected?.transport
        return (
          <Pressable
            key={String(candidate.transport)}
            style={({ pressed }) => [
              styles.pickerOption,
              { borderColor: checked ? theme.palette.sky.color : neutral.border },
              pressed && { opacity: interaction.pressedOpacity },
            ]}
            onPress={() => {
              if (!checked) onSelect(candidate)
            }}
            hitSlop={4}
            accessibilityRole="radio"
            accessibilityState={{ checked }}
            testID={`${testIDPrefix}-option-${candidate.transport}`}
          >
            <Text
              style={[
                styles.pickerLabel,
                { color: checked ? theme.palette.sky.text : neutral.textSecondary },
              ]}
            >
              {formatCandidateTransport(candidate.transport)}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    gap: 36,
  },
  picker: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pickerOption: {
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
  },
  pickerLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  failureNote: {
    color: theme.neutral.textSecondary,
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
})
