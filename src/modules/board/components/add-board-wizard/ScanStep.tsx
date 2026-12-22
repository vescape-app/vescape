import { useEffect, useMemo, useState, type RefObject } from 'react'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { Text } from '@/components/base/Text'
import {
  ArrowRightIcon,
  BluetoothIcon,
  CaretDownIcon,
  CaretRightIcon,
  CheckCircleIcon,
  WifiHighIcon,
  WifiLowIcon,
  WifiSlashIcon,
} from 'phosphor-react-native'
import { useShallow } from 'zustand/react/shallow'

import { SCROLL_TOP_FADE_HEIGHT } from '@/components/base/ScrollTopFade'
import { Button } from '@/components/base/Button'
import { DeviceRow } from '@/components/base/DeviceRow'
import { theme } from '@/constants/theme'
import { BoardLinkTimeline } from '@/modules/board/components/BoardLinkTimeline'
import type { UseAddBoardWizard } from '@/modules/board/hooks/useAddBoardWizard'
import { useBoardLink } from '@/modules/board/hooks/useBoardLink'
import { formatBmsSuffix, formatBoardTransport } from '@/modules/board/lib/boardTransport'
import { NUS_SERVICE_UUID, useBleStore } from '@/modules/board/store/bleStore'
import { usePermissions } from '@/modules/settings/hooks/usePermissions'
import { canScanForBoards } from '@/modules/board/lib/boardScan'

interface Props {
  wizard: UseAddBoardWizard
  onLinkActiveStepIndexChange?: (index: number) => void
  scrollRef?: RefObject<ScrollView | null>
}

export function ScanStep({ wizard, onLinkActiveStepIndexChange, scrollRef }: Props) {
  if (wizard.pairPhase === 'probing') {
    return (
      <LinkStep
        wizard={wizard}
        scrollRef={scrollRef}
        onLinkActiveStepIndexChange={onLinkActiveStepIndexChange}
      />
    )
  }
  return <ScanSelectStep wizard={wizard} />
}

function LinkStep({ wizard, onLinkActiveStepIndexChange, scrollRef }: Props) {
  const link = useBoardLink(wizard.bleId || null, wizard.boardId)

  return (
    <View style={styles.scroll}>
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={styles.step}
        keyboardShouldPersistTaps="handled"
      >
        <BoardLinkTimeline
          phase={link.phase}
          progress={link.progress}
          candidates={link.candidates}
          selected={link.selected}
          onSelect={link.select}
          deviceLabel={wizard.bleName || wizard.bleId}
          bleId={wizard.bleId}
          testIDPrefix="add-board-link"
          onActiveStepIndexChange={onLinkActiveStepIndexChange}
        />
      </ScrollView>
      <View style={styles.footer}>
        {link.phase === 'failed' ? (
          <>
            <Button
              label="Retry"
              variant="tune"
              icon={WifiHighIcon}
              onPress={link.retry}
              testID="add-board-link-retry"
            />
            <Button
              label="Choose another device"
              variant="secondary"
              icon={BluetoothIcon}
              onPress={wizard.clearDevice}
              testID="add-board-link-choose-another"
            />
            <Button
              label="Create offline"
              variant="secondary"
              onPress={wizard.continueOffline}
              testID="add-board-link-offline"
            />
          </>
        ) : (
          <Button
            label="Continue"
            variant="tune"
            icon={CheckCircleIcon}
            disabled={link.phase !== 'picking' || link.selectedLink == null || link.isFinalizing}
            loading={link.isFinalizing}
            onPress={() => {
              if (link.selectedLink) wizard.onDeviceProbed(link.selectedLink)
            }}
            testID="add-board-link-save"
          />
        )}
      </View>
    </View>
  )
}

function ScanSelectStep({ wizard }: { wizard: UseAddBoardWizard }) {
  const { status, request } = usePermissions()
  const { devices, error, startScan, stopScan, isScanning } = useBleStore(
    useShallow((state) => ({
      devices: state.devices,
      error: state.error,
      startScan: state.startScan,
      stopScan: state.stopScan,
      isScanning: state.scanStatus === 'scanning',
    })),
  )
  const [showOther, setShowOther] = useState(false)

  useEffect(() => {
    void request()
  }, [request])

  useEffect(() => {
    if (canScanForBoards(status)) startScan()
    return () => stopScan()
  }, [status, startScan, stopScan])

  const { vescDevices, otherDevices } = useMemo(() => {
    const vesc = []
    const other = []
    for (const device of devices) {
      if (device.serviceUUIDs.some((uuid) => uuid.toLowerCase() === NUS_SERVICE_UUID)) {
        vesc.push(device)
      } else {
        other.push(device)
      }
    }
    return { vescDevices: vesc, otherDevices: other }
  }, [devices])

  const SignalIcon = isScanning ? WifiHighIcon : devices.length > 0 ? WifiLowIcon : WifiSlashIcon

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.step}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.header}>
        <BluetoothIcon size={20} color={theme.palette.sky.color} weight="duotone" />
        <Text style={styles.title}>Pair your board</Text>
        <View style={styles.headerSpacer} />
        {wizard.draftLink ? (
          <Button
            label="Next"
            variant="accent"
            size="sm"
            icon={ArrowRightIcon}
            iconPosition="right"
            onPress={wizard.next}
            testID="add-board-pair-next"
            style={styles.headerActionButton}
          />
        ) : (
          <Button
            label="Skip"
            variant="accent"
            size="sm"
            icon={ArrowRightIcon}
            iconPosition="right"
            onPress={wizard.continueOffline}
            testID="add-board-skip-pairing"
            style={styles.headerActionButton}
          />
        )}
      </View>

      {wizard.draftLink ? (
        <>
          <View style={styles.pairedBanner}>
            <BluetoothIcon size={16} color={theme.palette.green.color} weight="duotone" />
            <Text style={styles.pairedText}>
              Linked to {wizard.bleName || wizard.bleId} ·{' '}
              {formatBoardTransport(wizard.draftLink.transport)}
              {formatBmsSuffix(wizard.draftLink.hasBms)}
            </Text>
          </View>
          <Button
            label="Change device"
            variant="secondary"
            icon={BluetoothIcon}
            onPress={wizard.clearDevice}
          />
        </>
      ) : (
        <>
          <View style={styles.scanHeader}>
            {isScanning && <ActivityIndicator color={theme.palette.sky.color} size="small" />}
            <SignalIcon
              size={14}
              color={isScanning ? theme.palette.sky.color : theme.neutral.textMuted}
              weight="bold"
            />
            <Text style={styles.scanStatus}>
              {status === 'denied'
                ? 'Bluetooth permission required'
                : error
                  ? error
                  : isScanning
                    ? 'Scanning for nearby boards…'
                    : 'No boards found'}
            </Text>
          </View>
          {vescDevices.map((device) => (
            <DeviceRow
              key={device.id}
              id={device.id}
              name={device.name}
              rssi={device.rssi}
              onPress={() => wizard.selectDevice(device.id, device.name)}
            />
          ))}
          {vescDevices.length === 0 && devices.length === 0 && isScanning && (
            <Text style={styles.emptyHint}>Boards will appear as they are found</Text>
          )}
          {otherDevices.length > 0 && (
            <>
              <Pressable
                style={styles.otherDevicesToggle}
                onPress={() => setShowOther((visible) => !visible)}
                hitSlop={8}
              >
                {showOther ? (
                  <CaretDownIcon size={12} color={theme.neutral.textMuted} weight="bold" />
                ) : (
                  <CaretRightIcon size={12} color={theme.neutral.textMuted} weight="bold" />
                )}
                <Text style={styles.otherDevicesLabel}>Other devices ({otherDevices.length})</Text>
              </Pressable>
              {showOther &&
                otherDevices.map((device) => (
                  <DeviceRow
                    key={device.id}
                    id={device.id}
                    name={device.name}
                    rssi={device.rssi}
                    onPress={() => wizard.selectDevice(device.id, device.name)}
                  />
                ))}
            </>
          )}
        </>
      )}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
  },
  step: {
    flexGrow: 1,
    paddingTop: SCROLL_TOP_FADE_HEIGHT,
    gap: 14,
  },
  footer: {
    gap: 10,
    paddingTop: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerSpacer: {
    flex: 1,
  },
  title: {
    color: theme.neutral.textPrimary,
    fontSize: 20,
    fontWeight: '800',
  },
  headerActionButton: {
    height: 28,
    paddingHorizontal: 10,
  },
  scanHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  scanStatus: {
    flex: 1,
    minWidth: 0,
    color: theme.neutral.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  emptyHint: {
    color: theme.neutral.textDim,
    textAlign: 'center',
    marginTop: 32,
    fontSize: 13,
  },
  otherDevicesToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 8,
  },
  otherDevicesLabel: {
    color: theme.neutral.textMuted,
    fontSize: 13,
    fontWeight: '600',
  },
  pairedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: theme.palette.green.bg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.palette.green.border,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  pairedText: {
    color: theme.palette.green.text,
    fontSize: 14,
    fontWeight: '600',
  },
})
