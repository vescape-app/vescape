import { StyleSheet, View } from 'react-native'
import {
  ClockIcon,
  EngineIcon,
  GaugeIcon,
  LightningIcon,
  LinkBreakIcon,
  PencilSimpleIcon,
  PlusIcon,
  WarningDiamondIcon,
  WrenchIcon,
  type Icon,
} from 'phosphor-react-native'
import type { BoardWarningSeverity } from 'vescape-core'

import { Text } from '@/components/base/Text'
import { EdgeDrawer } from '@/components/overlays/EdgeDrawer'
import type { Overlay } from '@/components/overlays/useOverlay'
import { Placeholder } from '@/components/base/Placeholder'
import { TickText } from '@/components/base/TickText'
import { Touchable } from '@/components/base/Touchable'
import type { Board } from '@/modules/board/store/boardStore'
import { severityStatus } from '@/modules/board/constants/boardWarnings'
import { liveTelemetryRuntime } from '@/modules/board/lib/liveTelemetryRuntime'
import { useResolvedSecondaryWidgetSurface } from '@/components/widgets/widgetSurface'
import { fmtTimeAgo } from '@/helpers/format'
import { formatDistanceMeters } from '@/helpers/units'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { batteryVisual } from '@/modules/board/lib/batteryVisual'
import { railColorOption } from '@/modules/board/lib/railColor'
import { interaction, theme, type ThemeColor } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { useResolvedColor } from '@/hooks/useTheme'
import { BoardModelPreview } from '@/modules/board/components/BoardModelPreview'
import { OdometerCounter, SavedOdometerCounter } from '@/modules/board/components/OdometerCounter'

export interface BoardSelectorLink {
  count: number
  onPress: () => void
}

interface BoardSelectorContentProps {
  boards: Board[]
  accessories?: React.ReactNode
  activeBoardId: string | null
  activeBoardLive?: boolean
  warnings?: (BoardSelectorLink & { severity: BoardWarningSeverity | null }) | undefined
  faults?: BoardSelectorLink | undefined
  onSelectBoard: (id: string) => void
  onAddBoard: () => void
  onEditBoard: (id: string) => void
  onBoardConfig: (id: string) => void
}

interface BoardSelectorSheetProps extends BoardSelectorContentProps {
  overlay: Overlay
}

const PULL_RATE_FONT_SIZE = 11
const PULL_RATE_WIDTH = 46

function MetaItem({
  icon: ItemIcon,
  color,
  text,
  mono = false,
}: {
  icon: Icon
  color: ThemeColor
  text: string
  mono?: boolean
}) {
  const styles = useStyles()
  return (
    <View style={styles.metaItem}>
      <ItemIcon size={12} color={color} weight="duotone" />
      <Text
        variant="caption"
        mono={mono}
        weight={mono ? '600' : '500'}
        tone={mono ? 'muted' : 'dim'}
      >
        {text}
      </Text>
    </View>
  )
}

function boardAccent(board: Board): ThemeColor {
  return railColorOption(board.personalization?.railColorId).value
}

function StaleMeta({ board, counter = false }: { board: Board; counter?: boolean }) {
  const styles = useStyles()
  const { distanceUnit } = useUserPreferences()
  if (!board.link) {
    return <MetaItem icon={LinkBreakIcon} color={theme.neutral.textDim} text="Not linked" />
  }
  const battery = board.lastBattery
  const odometer = board.lastOdometer
  const lastSeenAt = Math.max(battery?.at ?? 0, odometer?.at ?? 0)
  const battVisual = battery ? batteryVisual(battery.percent / 100) : null
  return (
    <View style={styles.metaItems}>
      {odometer && counter && <SavedOdometerCounter meters={odometer.meters} />}
      {odometer && !counter && (
        <MetaItem
          icon={GaugeIcon}
          color={boardAccent(board)}
          text={formatDistanceMeters(odometer.meters, distanceUnit)}
          mono
        />
      )}
      {battery && battVisual && (
        <MetaItem
          icon={battVisual.icon}
          color={battVisual.iconColor}
          text={`${Math.round(battery.percent)}%`}
          mono
        />
      )}
      <MetaItem
        icon={ClockIcon}
        color={theme.neutral.textMuted}
        text={lastSeenAt > 0 ? fmtTimeAgo(lastSeenAt) : 'Never connected'}
      />
    </View>
  )
}

function ActiveMeta({ board, live }: { board: Board; live: boolean }) {
  const styles = useStyles()
  const liveColor = useResolvedColor(theme.status.success.color)
  if (!live) return <StaleMeta board={board} counter />
  return (
    <View style={styles.metaItems}>
      <OdometerCounter meters={liveTelemetryRuntime.values.odometerM} />
      <View style={styles.metaLine}>
        <View style={[styles.dot, { borderColor: liveColor, backgroundColor: liveColor }]} />
        <TickText
          value={liveTelemetryRuntime.values.pullRateHz}
          decimals={0}
          unit=" Hz"
          size={PULL_RATE_FONT_SIZE}
          width={PULL_RATE_WIDTH}
          color={liveColor}
        />
      </View>
    </View>
  )
}

interface StripLink {
  key: string
  icon: Icon
  label: string
  color: ThemeColor
  count?: number
  testID?: string
  onPress: () => void
}

function LinksStrip({ links }: { links: StripLink[] }) {
  const styles = useStyles()
  return (
    <View style={styles.strip}>
      {links.map(
        ({ key, icon: LinkIcon, label, color: activeColor, count, testID, onPress }, i) => {
          const color = count === 0 ? theme.neutral.textMuted : activeColor
          return (
            <View key={key} style={styles.stripCell}>
              {i > 0 && <View style={styles.stripDivider} />}
              <Touchable
                feedback="row"
                onPress={onPress}
                style={styles.segment}
                testID={testID}
                accessibilityLabel={count ? `${label}, ${count}` : label}
              >
                <View style={styles.segmentGlyph}>
                  <LinkIcon size={17} color={color} weight="duotone" />
                  {count != null && count > 0 && (
                    <View style={[styles.countRing, { borderColor: color }]}>
                      <Text style={[styles.count, { color }]}>{count}</Text>
                    </View>
                  )}
                </View>
                <Text variant="caption" weight="600" tone="muted">
                  {label}
                </Text>
              </Touchable>
            </View>
          )
        },
      )}
    </View>
  )
}

function BoardIcon({ board }: { board: Board }) {
  const styles = useStyles()
  return (
    <View style={styles.boardIcon}>
      <BoardModelPreview
        railId={board.personalization?.railId}
        railColorId={board.personalization?.railColorId}
        size={64}
        simple
      />
    </View>
  )
}

export function BoardSelectorContent({
  boards,
  accessories,
  activeBoardId,
  activeBoardLive = false,
  warnings,
  faults,
  onSelectBoard,
  onAddBoard,
  onEditBoard,
  onBoardConfig,
}: BoardSelectorContentProps) {
  const styles = useStyles()
  const cardSurface = useResolvedSecondaryWidgetSurface()
  const active = boards.find((b) => b.id === activeBoardId)
  const others = boards.filter((b) => b.id !== active?.id)

  return (
    <>
      {active && (
        <View style={[styles.activeBlock, cardSurface]}>
          <Touchable
            feedback="row"
            style={[styles.row, styles.activeRow]}
            onPress={() => onEditBoard(active.id)}
            android_ripple={interaction.ripple}
            accessibilityLabel={`Edit ${active.name}`}
            testID="board-edit-button"
          >
            <BoardIcon board={active} />
            <View style={styles.rowInfo}>
              <Text variant="label" weight="700" numberOfLines={1}>
                {active.name}
              </Text>
              <ActiveMeta board={active} live={activeBoardLive} />
            </View>
            <PencilSimpleIcon size={18} color={theme.neutral.textMuted} weight="duotone" />
          </Touchable>
          <LinksStrip
            links={[
              ...(warnings
                ? [
                    {
                      key: 'warnings',
                      icon: EngineIcon,
                      label: 'Warnings',
                      color: severityStatus(warnings.severity ?? 'warn').color,
                      count: warnings.count,
                      onPress: warnings.onPress,
                    },
                  ]
                : []),
              ...(faults
                ? [
                    {
                      key: 'faults',
                      icon: WarningDiamondIcon,
                      label: 'VESC faults',
                      color: theme.status.caution.color,
                      count: faults.count,
                      onPress: faults.onPress,
                    },
                  ]
                : []),
              {
                key: 'config',
                icon: WrenchIcon,
                label: 'Board config',
                color: theme.neutral.textMuted,
                testID: 'board-config-button',
                onPress: () => onBoardConfig(active.id),
              },
            ]}
          />
        </View>
      )}

      <View style={styles.frame}>
        {boards.length === 0 ? (
          <Placeholder
            icon={LightningIcon}
            description="No boards yet. Add your board to connect over Bluetooth."
            compact
          />
        ) : null}
        {others.map((board) => (
          <Touchable
            key={board.id}
            feedback="row"
            style={[cardSurface, styles.row]}
            onPress={() => onSelectBoard(board.id)}
            accessibilityLabel={`Select ${board.name}`}
          >
            <BoardIcon board={board} />
            <View style={styles.rowInfo}>
              <Text variant="body" weight="600" tone="secondary" numberOfLines={1}>
                {board.name}
              </Text>
              <View style={styles.metaLine}>
                <StaleMeta board={board} />
              </View>
            </View>
            <Touchable
              onPress={() => onEditBoard(board.id)}
              hitSlop={8}
              accessibilityLabel={`Edit ${board.name}`}
            >
              <PencilSimpleIcon size={15} color={theme.neutral.textDim} weight="bold" />
            </Touchable>
          </Touchable>
        ))}

        <Touchable
          feedback="row"
          style={[styles.row, styles.addRow]}
          onPress={onAddBoard}
          testID="board-selector-add-board"
          accessibilityLabel="Add new board"
        >
          <View style={styles.addIcon}>
            <PlusIcon size={16} color={theme.palette.sky.color} weight="bold" />
          </View>
          <Text variant="detail" weight="600" tone="sky">
            Add new board
          </Text>
        </Touchable>
      </View>

      {accessories ? (
        <>
          <View style={styles.sectionDivider} />
          {accessories}
        </>
      ) : null}
    </>
  )
}

export function BoardSelectorSheet({ overlay, ...content }: BoardSelectorSheetProps) {
  return (
    <EdgeDrawer
      {...overlay.props}
      edge="top"
      title="Boards"
      icon={LightningIcon}
      iconColor={theme.palette.sky.color}
      backdropTestID="board-selector-backdrop"
    >
      <BoardSelectorContent {...content} />
    </EdgeDrawer>
  )
}

const useStyles = createThemedStyles((t) => ({
  frame: {
    width: '100%',
    gap: 6,
  },
  sectionDivider: {
    height: StyleSheet.hairlineWidth * 2,
    alignSelf: 'stretch',
    backgroundColor: t.alpha(t.neutral.border, 0.6),
    marginTop: 8,
    marginBottom: 10,
  },
  activeBlock: {
    marginBottom: 4,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 10,
    gap: 10,
  },
  activeRow: {
    paddingVertical: 14,
    paddingHorizontal: 14,
    gap: 12,
  },
  rowInfo: {
    flex: 1,
    gap: 3,
  },
  boardIcon: {
    width: 68,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },

  metaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    borderWidth: 1.5,
  },
  metaItems: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    columnGap: 10,
    rowGap: 2,
  },
  metaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  strip: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: t.neutral.border,
  },
  stripCell: {
    flex: 1,
    flexDirection: 'row',
  },
  stripDivider: {
    width: StyleSheet.hairlineWidth * 2,
    backgroundColor: t.neutral.border,
  },
  segment: {
    flex: 1,
    alignItems: 'center',
    gap: 5,
    paddingVertical: 12,
  },
  segmentGlyph: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  countRing: {
    position: 'absolute',
    left: 11,
    top: -4,
    minWidth: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth * 2,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 2,
  },
  count: {
    fontFamily: theme.mono('700'),
    fontSize: 8,
    lineHeight: 9,
  },

  addRow: {
    paddingVertical: 8,
    borderRadius: 8,
  },
  addIcon: {
    width: 32,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.alpha(t.neutral.border, 0.6),
    alignItems: 'center',
    justifyContent: 'center',
  },
}))
