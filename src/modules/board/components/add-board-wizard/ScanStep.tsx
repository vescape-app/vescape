import { useState } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import {
  ArrowRightIcon,
  ArrowsClockwiseIcon,
  BluetoothIcon,
  MagnifyingGlassIcon,
} from 'phosphor-react-native'

import { Button } from '@/components/base/Button'
import { FLOATING_ACTION_CLEARANCE, FloatingAction } from '@/components/controls/FloatingAction'
import { boardLinkTop, BoardLinkTimeline } from '@/modules/board/components/BoardLinkTimeline'
import { BoardScanPanel } from '@/modules/board/components/BoardScanPanel'
import type { UseAddBoardWizard } from '@/modules/board/hooks/useAddBoardWizard'
import { useBoardLink } from '@/modules/board/hooks/useBoardLink'
import { linkCandidate } from '@/modules/board/lib/boardLinkSteps'

export function ScanStep({ wizard }: { wizard: UseAddBoardWizard }) {
  const [height, setHeight] = useState(0)
  const paddingTop = boardLinkTop(height)

  return (
    <View style={styles.fill} onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>
      {wizard.pairPhase === 'probing' ? (
        <LinkStep wizard={wizard} paddingTop={paddingTop} />
      ) : wizard.draftLink ? (
        <LinkedStep wizard={wizard} paddingTop={paddingTop} />
      ) : (
        <BoardScanPanel onSelect={(device) => wizard.selectDevice(device.id, device.name)}>
          <Button
            label="Add without linking"
            variant="secondary"
            onPress={wizard.continueOffline}
            testID="add-board-skip-pairing"
          />
        </BoardScanPanel>
      )}
    </View>
  )
}

interface LinkProps {
  wizard: UseAddBoardWizard
  paddingTop: number
}

function LinkStep({ wizard, paddingTop }: LinkProps) {
  const link = useBoardLink(wizard.bleId || null, wizard.boardId)
  const { selectedLink } = link

  return (
    <View style={styles.fill}>
      <ScrollView style={styles.fill} contentContainerStyle={[styles.content, { paddingTop }]}>
        <BoardLinkTimeline
          phase={link.phase}
          progress={link.progress}
          candidates={link.candidates}
          selected={link.selected}
          linked={selectedLink !== null}
          onSelect={link.select}
          deviceLabel={wizard.bleName || wizard.bleId}
          testIDPrefix="add-board-link"
        />
      </ScrollView>
      {link.phase === 'failed' ? (
        <FloatingAction>
          <Button
            label="Choose another"
            variant="accent"
            icon={MagnifyingGlassIcon}
            onPress={wizard.clearDevice}
            testID="add-board-link-choose-another"
          />
          <Button
            label="Retry"
            variant="secondary"
            icon={ArrowsClockwiseIcon}
            onPress={link.retry}
            testID="add-board-link-retry"
          />
          <Button
            label="Add without linking"
            variant="secondary"
            onPress={wizard.continueOffline}
            testID="add-board-link-offline"
          />
        </FloatingAction>
      ) : selectedLink ? (
        <LinkedActions
          onChange={wizard.clearDevice}
          onContinue={() => wizard.onDeviceProbed(selectedLink)}
          continueTestID="add-board-link-save"
        />
      ) : (
        <FloatingAction>
          <Button
            label="Cancel"
            variant="secondary"
            onPress={wizard.clearDevice}
            testID="add-board-link-cancel"
          />
        </FloatingAction>
      )}
    </View>
  )
}

function LinkedStep({ wizard, paddingTop }: LinkProps) {
  const candidate = wizard.draftLink ? linkCandidate(wizard.draftLink) : null
  return (
    <View style={styles.fill}>
      <ScrollView style={styles.fill} contentContainerStyle={[styles.content, { paddingTop }]}>
        <BoardLinkTimeline
          phase="picking"
          progress={null}
          candidates={candidate ? [candidate] : []}
          selected={candidate}
          linked
          deviceLabel={wizard.bleName || wizard.bleId}
          testIDPrefix="add-board-linked"
        />
      </ScrollView>
      <LinkedActions
        onChange={wizard.clearDevice}
        onContinue={wizard.next}
        continueTestID="add-board-pair-next"
      />
    </View>
  )
}

function LinkedActions({
  onChange,
  onContinue,
  continueTestID,
}: {
  onChange: () => void
  onContinue: () => void
  continueTestID: string
}) {
  return (
    <FloatingAction>
      <Button
        label="Change board"
        variant="secondary"
        icon={BluetoothIcon}
        onPress={onChange}
        testID="add-board-change-board"
      />
      <Button
        label="Continue"
        variant="success"
        icon={ArrowRightIcon}
        iconPosition="right"
        onPress={onContinue}
        testID={continueTestID}
      />
    </FloatingAction>
  )
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
    paddingHorizontal: 16,
    paddingBottom: FLOATING_ACTION_CLEARANCE + 60,
  },
})
