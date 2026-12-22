import { StyleSheet, View } from 'react-native'
import {
  ArrowDownIcon,
  ArrowsClockwiseIcon,
  ArrowUpIcon,
  BluetoothSlashIcon,
  CheckIcon,
  DeviceMobileIcon,
  NotEqualsIcon,
  PencilSimpleIcon,
  WarningIcon,
  type Icon,
} from 'phosphor-react-native'

import { TransferRoute, type TransferTone } from '@/components/base/TransferRoute'
import { OnewheelIcon } from '@/components/icons/OnewheelIcon'
import { theme } from '@/constants/theme'
import type {
  BoardConfigRouteIcon,
  BoardConfigRouteTone,
  BoardConfigRouteView,
} from '@/modules/board/lib/boardConfigRouteView'

const TONES: Record<BoardConfigRouteTone, TransferTone> = {
  ok: theme.status.success,
  busy: theme.palette.cyan,
  wait: theme.palette.sky,
  warn: theme.status.warning,
}

const ICONS: Record<BoardConfigRouteIcon, Icon> = {
  live: CheckIcon,
  pending: PencilSimpleIcon,
  saving: ArrowUpIcon,
  reading: ArrowDownIcon,
  connecting: ArrowsClockwiseIcon,
  disconnected: BluetoothSlashIcon,
  differs: NotEqualsIcon,
  failed: WarningIcon,
}

export function BoardConfigRoute({ view }: { view: BoardConfigRouteView }) {
  return (
    <View style={styles.container}>
      <TransferRoute
        testID="board-config-route"
        from={DeviceMobileIcon}
        to={OnewheelIcon}
        toSize={40}
        icon={ICONS[view.icon]}
        tone={TONES[view.tone]}
        fromTone={view.phoneSafe ? TONES.ok : undefined}
        link={view.link}
        status={view.status}
        detail={view.detail || undefined}
        fromLit={view.phoneLit}
        toLit={view.boardLit}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    paddingTop: 16,
    paddingBottom: 12,
  },
})
