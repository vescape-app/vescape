import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native'
import {
  ArrowsClockwiseIcon,
  BluetoothIcon,
  BluetoothSlashIcon,
  CaretDownIcon,
  CaretRightIcon,
  FootprintsIcon,
  GearSixIcon,
  LinkBreakIcon,
  LinkIcon,
  LockSimpleIcon,
  PowerIcon,
  ProhibitIcon,
  WarningIcon,
  type Icon,
} from 'phosphor-react-native'
import Animated, {
  Easing,
  FadeIn,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'

import { Button } from '@/components/base/Button'
import { DeviceRow } from '@/components/base/DeviceRow'
import { Text } from '@/components/base/Text'
import { ROUTE_CENTER_Y, routeNodeOffset } from '@/components/base/TransferRoute'
import { FLOATING_ACTION_CLEARANCE, FloatingAction } from '@/components/controls/FloatingAction'
import { OnewheelIcon } from '@/components/icons/OnewheelIcon'
import { ConfirmModal } from '@/components/modals/ConfirmModal'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { theme, type ThemeColor } from '@/constants/theme'
import { useResolvedColor } from '@/hooks/useTheme'
import { boardLinkTop, centeredTop } from '@/modules/board/components/BoardLinkTimeline'
import { PairRadar, RADAR_HEIGHT, type RadarBoard } from '@/modules/board/components/PairRadar'
import { useBoardScan } from '@/modules/board/hooks/useBoardScan'
import type { BoardScanView } from '@/modules/board/lib/boardScanView'
import { boardNamesLinkedTo, sharedDeviceNames } from '@/modules/board/lib/pairRadar'
import { useBleStore, type ScannedDevice } from '@/modules/board/store/bleStore'
import { useBoardStore } from '@/modules/board/store/boardStore'

const GLIDE_MS = 340
const SELECT_AT_MS = 250
const PAGE_PADDING = 16
const HEADING_HEIGHT = 48
const OTHERS_TOGGLE_HEIGHT = 44
const SCAN_HEIGHT = HEADING_HEIGHT + RADAR_HEIGHT + OTHERS_TOGGLE_HEIGHT

const TIPS: { icon: Icon; text: string }[] = [
  { icon: PowerIcon, text: 'Turn on\nor restart' },
  { icon: FootprintsIcon, text: 'Stand next\nto your board' },
  { icon: ProhibitIcon, text: 'Close or disconnect\nother apps' },
]

type BlockedView = Extract<BoardScanView, 'bluetooth-off' | 'blocked' | 'busy' | 'error'>

const BLOCKED_LOOK: Record<BlockedView, { icon: Icon; color: ThemeColor; text: ThemeColor }> = {
  'bluetooth-off': { icon: BluetoothSlashIcon, ...theme.palette.red },
  blocked: { icon: LockSimpleIcon, ...theme.palette.amber },
  busy: { icon: LinkIcon, ...theme.palette.amber },
  error: { icon: WarningIcon, ...theme.palette.red },
}

interface BoardScanPanelProps {
  onSelect: (device: ScannedDevice) => void
  exceptBoardId?: string
  children?: ReactNode
}

function heading(
  view: BoardScanView,
  boardCount: number,
  otherCount: number,
  error: string | undefined,
): { title: string; detail: string } {
  switch (view) {
    case 'found':
      return { title: 'Tap your board', detail: `${boardCount} nearby` }
    case 'searching':
      return { title: 'Looking for boards', detail: 'This takes a few seconds' }
    case 'none':
      return {
        title: 'Looking for boards',
        detail:
          otherCount > 0
            ? `${otherCount} other ${otherCount === 1 ? 'device' : 'devices'} nearby`
            : 'Still looking',
      }
    case 'bluetooth-off':
      return {
        title: 'Bluetooth is off',
        detail:
          Platform.OS === 'ios' ? 'Turn it on in Control Center' : 'Turn it on to find your board',
      }
    case 'blocked':
      return {
        title: 'Permission needed',
        detail:
          Platform.OS === 'ios'
            ? 'Allow Bluetooth to find your board'
            : 'Allow nearby devices and location',
      }
    case 'busy':
      return { title: 'A board is connected', detail: 'Disconnect it to find another one' }
    case 'error':
      return { title: 'The scan did not start', detail: error ?? 'Try again' }
  }
}

function turnOnBluetooth(): void {
  void Linking.sendIntent('android.bluetooth.adapter.action.REQUEST_ENABLE').catch(() =>
    Linking.sendIntent('android.settings.BLUETOOTH_SETTINGS'),
  )
}

export function BoardScanPanel({ onSelect, exceptBoardId, children }: BoardScanPanelProps) {
  const { view, boards, others, blips, error, rescan } = useBoardScan()
  const savedBoards = useBoardStore((state) => state.boards)
  const { width } = useWindowDimensions()
  const reducedMotion = useReducedMotion()
  const [showOthers, setShowOthers] = useState(false)
  const [duplicate, setDuplicate] = useState<ScannedDevice | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [pickedId, setPickedId] = useState<string | null>(null)
  const [height, setHeight] = useState(0)
  const radarTopRef = useRef(0)
  const scrollYRef = useRef(0)
  const pickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const progress = useSharedValue(0)
  const targetY = useSharedValue(0)

  useEffect(
    () => () => {
      if (pickTimerRef.current) clearTimeout(pickTimerRef.current)
    },
    [],
  )

  const sharedNames = sharedDeviceNames(boards)
  const describe = (device: ScannedDevice) => {
    const savedAs = boardNamesLinkedTo(savedBoards, device.id, exceptBoardId)
    const idHint = sharedNames.has(device.name) ? device.id.slice(-5) : null
    const added =
      savedAs.length === 0
        ? null
        : savedAs[0] === device.name
          ? 'Added'
          : `Added: ${savedAs.join(', ')}`
    return {
      savedAs,
      added: savedAs.length > 0,
      note: [added, idHint].filter(Boolean).join(' · ') || undefined,
    }
  }
  const boardsById = new Map(boards.map((device) => [device.id, device]))
  const radarBoards = blips.flatMap((blip): RadarBoard[] => {
    const device = boardsById.get(blip.id)
    if (!device) return []
    const { added, note } = describe(device)
    return [{ blip, name: device.name, note, added }]
  })
  const onRadar = new Set(blips.map((blip) => blip.id))
  const overflow = boards.filter((device) => !onRadar.has(device.id))

  const pick = (device: ScannedDevice) => {
    if (reducedMotion || !onRadar.has(device.id)) {
      onSelect(device)
      return
    }
    targetY.set(
      boardLinkTop(height) +
        ROUTE_CENTER_Y +
        scrollYRef.current -
        (radarTopRef.current + RADAR_HEIGHT / 2),
    )
    setPickedId(device.id)
    progress.set(withTiming(1, { duration: GLIDE_MS, easing: Easing.bezier(0.3, 0.8, 0.3, 1) }))
    pickTimerRef.current = setTimeout(() => onSelect(device), SELECT_AT_MS)
  }
  const press = (device: ScannedDevice) => {
    if (!describe(device).added) {
      pick(device)
      return
    }
    setDuplicate(device)
    setConfirming(true)
  }

  const blocked = view in BLOCKED_LOOK ? BLOCKED_LOOK[view as BlockedView] : undefined
  const { title, detail } = heading(view, boards.length, others.length, error)
  const fadeStyle = useAnimatedStyle(() => ({ opacity: 1 - progress.value }))
  const OthersCaret = showOthers ? CaretDownIcon : CaretRightIcon

  return (
    <View style={styles.fill} onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>
      <ScrollView
        style={[styles.fill, height === 0 && styles.unmeasured]}
        contentContainerStyle={[styles.content, { paddingTop: centeredTop(height, SCAN_HEIGHT) }]}
        scrollEventThrottle={32}
        onScroll={(event) => {
          scrollYRef.current = event.nativeEvent.contentOffset.y
        }}
      >
        <Animated.View style={[styles.heading, fadeStyle]}>
          <Text style={[styles.title, { color: blocked?.text ?? theme.palette.sky.text }]}>
            {title}
          </Text>
          <Text style={styles.detail}>{detail}</Text>
        </Animated.View>
        <View
          onLayout={(event) => {
            radarTopRef.current = event.nativeEvent.layout.y
          }}
        >
          <PairRadar
            width={width}
            boards={radarBoards}
            otherCount={others.length}
            blocked={blocked}
            pickedId={pickedId}
            glide={{
              progress,
              targetX: routeNodeOffset(width - PAGE_PADDING * 2),
              targetY,
            }}
            onPress={(id) => {
              const device = boardsById.get(id)
              if (device) press(device)
            }}
          />
          {view === 'none' ? <NoBoardInfo /> : null}
        </View>
        <Animated.View style={[styles.lists, fadeStyle]}>
          {overflow.length > 0 ? (
            <SettingsCard>
              {overflow.map((device) => (
                <DeviceRow
                  key={device.id}
                  id={device.id}
                  icon={OnewheelIcon}
                  accent={theme.palette.sky.color}
                  name={device.name}
                  note={describe(device).note}
                  rssi={device.rssi}
                  onPress={() => press(device)}
                />
              ))}
            </SettingsCard>
          ) : null}
          {others.length > 0 ? (
            <>
              <Pressable
                style={styles.othersToggle}
                onPress={() => setShowOthers((visible) => !visible)}
                accessibilityRole="button"
                accessibilityState={{ expanded: showOthers }}
                testID="pair-other-devices"
              >
                <OthersCaret size={14} color={theme.neutral.textSecondary} weight="bold" />
                <Text style={styles.othersLabel}>Other devices ({others.length})</Text>
              </Pressable>
              {showOthers ? (
                <SettingsCard>
                  {others.map((device) => (
                    <DeviceRow
                      key={device.id}
                      id={device.id}
                      icon={BluetoothIcon}
                      name={device.name}
                      note={describe(device).note}
                      rssi={device.rssi}
                      onPress={() => press(device)}
                    />
                  ))}
                </SettingsCard>
              ) : null}
            </>
          ) : null}
        </Animated.View>
      </ScrollView>
      <FloatingAction>
        {view === 'bluetooth-off' && Platform.OS === 'android' ? (
          <Button
            label="Turn on Bluetooth"
            variant="accent"
            icon={BluetoothIcon}
            onPress={turnOnBluetooth}
            testID="pair-turn-on-bluetooth"
          />
        ) : null}
        {view === 'blocked' ? (
          <Button
            label="Open settings"
            accent={theme.palette.amber.color}
            icon={GearSixIcon}
            onPress={() => Linking.openSettings()}
            testID="pair-open-settings"
          />
        ) : null}
        {view === 'busy' ? (
          <Button
            label="Disconnect"
            accent={theme.palette.amber.color}
            icon={LinkBreakIcon}
            onPress={() => useBleStore.getState().disconnect()}
            testID="pair-disconnect"
          />
        ) : null}
        {view === 'error' ? (
          <Button
            label="Try again"
            variant="accent"
            icon={ArrowsClockwiseIcon}
            onPress={rescan}
            testID="pair-rescan"
          />
        ) : null}
        {children}
      </FloatingAction>
      <ConfirmModal
        visible={confirming}
        title="Already added"
        message={
          duplicate
            ? `This is ${describe(duplicate).savedAs.join(' and ')} from your boards. Adding it again makes a second board with its own settings and history.`
            : ''
        }
        confirmLabel="Add again"
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false)
          if (duplicate) pick(duplicate)
        }}
      />
    </View>
  )
}

function NoBoardInfo() {
  const sky = useResolvedColor(theme.palette.sky.color)
  const bg = useResolvedColor(theme.neutral.bg)
  return (
    <Animated.View
      entering={FadeIn}
      pointerEvents="none"
      style={[styles.infoWrap, { backgroundColor: bg }]}
    >
      <View
        style={[
          styles.info,
          { backgroundColor: theme.alpha(sky, 0.1), borderColor: theme.alpha(sky, 0.4) },
        ]}
      >
        <Text style={styles.infoTitle}>No board yet</Text>
        <View style={styles.tips}>
          {TIPS.map(({ icon: TipIcon, text }, index) => (
            <View key={text} style={[styles.tip, index !== 1 && styles.sideTip]}>
              <TipIcon size={24} color={theme.palette.sky.color} weight="duotone" />
              <Text style={styles.tipText}>{text}</Text>
            </View>
          ))}
        </View>
      </View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  unmeasured: {
    opacity: 0,
  },
  content: {
    flexGrow: 1,
    paddingBottom: FLOATING_ACTION_CLEARANCE + PAGE_PADDING,
  },
  heading: {
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: PAGE_PADDING,
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
    textAlign: 'center',
  },
  detail: {
    color: theme.neutral.textSecondary,
    fontSize: 14,
    fontWeight: '500',
    textAlign: 'center',
  },
  lists: {
    gap: 8,
    paddingHorizontal: PAGE_PADDING,
  },
  othersToggle: {
    minHeight: OTHERS_TOGGLE_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 4,
  },
  othersLabel: {
    color: theme.neutral.textSecondary,
    fontSize: 13,
    fontWeight: '700',
  },
  infoWrap: {
    position: 'absolute',
    left: PAGE_PADDING,
    right: PAGE_PADDING,
    bottom: 8,
    borderRadius: 12,
  },
  info: {
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  infoTitle: {
    color: theme.palette.sky.text,
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
  },
  tips: {
    flexDirection: 'row',
    gap: 4,
  },
  tip: {
    alignItems: 'center',
    gap: 6,
  },
  sideTip: {
    flex: 1,
  },
  tipText: {
    color: theme.neutral.textPrimary,
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 17,
    textAlign: 'center',
  },
})
