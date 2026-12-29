import { ArrowsDownUpIcon, CaretDownIcon, CaretUpIcon } from 'phosphor-react-native'
import type { RefObject } from 'react'
import { Pressable, StyleSheet, View, type ViewStyle } from 'react-native'

import { Text } from '@/components/base/Text'
import { RulerDial } from '@/components/controls/dial/RulerDial'
import { ExpandingWidget } from '@/components/widgets/ExpandingWidget'
import { theme } from '@/constants/theme'
import { pressHaptic } from '@/helpers/haptics'
import {
  BOARD_MOVE_STRENGTH_MAX_PERCENT,
  BOARD_MOVE_STRENGTH_MIN_PERCENT,
  BOARD_MOVE_STRENGTH_STEP_PERCENT,
  useBoardMoveControl,
} from '@/modules/board/hooks/useBoardMoveControl'

export function BoardMoveControl({ focusAnchor }: { focusAnchor: RefObject<View | null> }) {
  return (
    <ExpandingWidget
      icon={ArrowsDownUpIcon}
      title="Move"
      accent={theme.palette.cyan.color}
      body={BoardMoveBody}
      surface={false}
      focusAnchor={focusAnchor}
    />
  )
}

function BoardMoveBody() {
  const {
    canCommand,
    blockedMessage,
    strengthPercent,
    setStrengthPercent,
    moveForward,
    moveBackward,
    stopMove,
  } = useBoardMoveControl()

  return (
    <>
      <View style={styles.pill}>
        <MoveButton
          icon={CaretUpIcon}
          label="Move board forward"
          half={styles.topHalf}
          disabled={!canCommand}
          onPressIn={moveForward}
          onPressOut={stopMove}
        />
        <MoveButton
          icon={CaretDownIcon}
          label="Move board backward"
          half={styles.bottomHalf}
          disabled={!canCommand}
          onPressIn={moveBackward}
          onPressOut={stopMove}
        />
      </View>

      <View style={styles.strength}>
        <Text style={styles.strengthLabel}>Strength</Text>
        <RulerDial
          value={strengthPercent}
          unit="%"
          min={BOARD_MOVE_STRENGTH_MIN_PERCENT}
          max={BOARD_MOVE_STRENGTH_MAX_PERCENT}
          step={BOARD_MOVE_STRENGTH_STEP_PERCENT}
          color={theme.palette.cyan.color}
          onValueChange={setStrengthPercent}
        />
        <Text style={styles.strengthHint}>Board still caps this with its own remote limits.</Text>
      </View>

      {!canCommand ? (
        <Text style={styles.disabledNote}>{blockedMessage ?? 'Connect board to move it.'}</Text>
      ) : null}
    </>
  )
}

function MoveButton({
  icon: Icon,
  label,
  half,
  disabled,
  onPressIn,
  onPressOut,
}: {
  icon: typeof CaretUpIcon
  label: string
  half: ViewStyle
  disabled: boolean
  onPressIn: () => void
  onPressOut: () => void
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPressIn={() => {
        pressHaptic()
        onPressIn()
      }}
      onPressOut={onPressOut}
      style={({ pressed }) => [
        styles.button,
        half,
        disabled && styles.buttonDisabled,
        pressed && !disabled && styles.buttonPressed,
      ]}
    >
      <Icon size={36} color={theme.palette.cyan.color} weight="bold" />
    </Pressable>
  )
}

const PILL_WIDTH = 198
const HALF_HEIGHT = 112
const CUT_GAP = 4
const CUT_RADIUS = 10

const styles = StyleSheet.create({
  pill: {
    alignSelf: 'center',
    width: PILL_WIDTH,
    gap: CUT_GAP,
  },
  button: {
    height: HALF_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: theme.palette.cyan.border,
    backgroundColor: theme.control.background,
  },
  topHalf: {
    borderTopLeftRadius: PILL_WIDTH / 2,
    borderTopRightRadius: PILL_WIDTH / 2,
    borderBottomLeftRadius: CUT_RADIUS,
    borderBottomRightRadius: CUT_RADIUS,
  },
  bottomHalf: {
    borderTopLeftRadius: CUT_RADIUS,
    borderTopRightRadius: CUT_RADIUS,
    borderBottomLeftRadius: PILL_WIDTH / 2,
    borderBottomRightRadius: PILL_WIDTH / 2,
  },
  buttonPressed: {
    backgroundColor: theme.palette.cyan.bg,
  },
  buttonDisabled: {
    opacity: 0.35,
  },
  strength: {
    marginTop: 14,
    gap: 6,
  },
  strengthLabel: {
    color: theme.neutral.textPrimary,
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
  },
  strengthHint: {
    color: theme.neutral.textMuted,
    fontSize: 12,
    textAlign: 'center',
  },
  disabledNote: {
    marginTop: 10,
    color: theme.neutral.textMuted,
    fontSize: 12,
    textAlign: 'center',
  },
})
