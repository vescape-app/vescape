import { ArrowsClockwiseIcon, ClockCounterClockwiseIcon } from 'phosphor-react-native'
import { StyleSheet, View } from 'react-native'

import { IconButton } from '@/components/base/IconButton'

export function TuneHeaderActions({
  showHistory,
  showReadBoard,
  readingBoard,
  readBoardDisabled,
  onOpenHistory,
  onReadBoard,
}: {
  showHistory: boolean
  showReadBoard: boolean
  readingBoard: boolean
  readBoardDisabled: boolean
  onOpenHistory: () => void
  onReadBoard: () => void
}) {
  return (
    <View style={styles.row}>
      {showHistory ? (
        <IconButton
          icon={ClockCounterClockwiseIcon}
          onPress={onOpenHistory}
          accessibilityLabel="Tune history"
        />
      ) : null}
      {showReadBoard ? (
        <IconButton
          icon={ArrowsClockwiseIcon}
          onPress={onReadBoard}
          loading={readingBoard}
          disabled={readBoardDisabled}
          accessibilityLabel="Read board config"
        />
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: 8,
  },
})
