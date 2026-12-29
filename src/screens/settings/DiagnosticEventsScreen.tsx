import { formatClock, formatDateTime } from '@/helpers/time'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { useAsyncAction } from '@/hooks/useAsyncAction'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { ActivityIndicator, View, type ListRenderItemInfo } from 'react-native'
import { InlineError } from '@/components/base/InlineError'
import { Card } from '@/components/base/Card'
import { Page } from '@/components/base/Page'
import { PageFlatList } from '@/components/base/PageFlatList'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { useNavigation } from 'expo-router'
import { ExportIcon, ListIcon, TrashIcon } from 'phosphor-react-native'
import { clearDiagnosticEvents, type LocalDiagnosticEvent } from 'vescape-core'

import { ConfirmModal } from '@/components/modals/ConfirmModal'
import { IconButton } from '@/components/base/IconButton'
import { IconHero } from '@/components/settings/IconHero'
import { theme, type ThemeColor } from '@/constants/theme'
import { useShareEventLog } from '@/modules/diagnostics/hooks/useShareEventLog'
import { olderEvents } from '@/modules/diagnostics/lib/eventLog'
import { installedAppVersion } from '@/modules/profile/lib/installedAppVersion'
import type { TrioIcons } from '@/components/base/IconTrio'

const EVENT_LOG_ICONS: TrioIcons = [
  { icon: ExportIcon, accent: 'sky' },
  { icon: ListIcon, accent: 'cyan' },
  { icon: TrashIcon, accent: 'red' },
]

const PAGE_SIZE = 50

const GOOD_EVENTS = new Set([
  'board_ready',
  'external_battery_live',
  'board_probe_ble_connected',
  'board_probe_bms_detected',
  'board_probe_completed',
  'board_probe_firmware_detected',
  'board_probe_refloat_detected',
  'board_probe_service_ready',
  'board_probe_telemetry_confirmed',
  'board_probe_transport_confirmed',
  'gatt_connected',
  'gatt_ready',
  'gps_fix_recovered',
  'gps_updates_started',
  'reconnect_scan_found',
  'telemetry_polling_started',
  'watch_mirror_present',
  'watch_mirror_launched',
  'watch_frame_send_recovered',
])

const INFO_EVENTS = new Set([
  'ble_connect_started',
  'external_battery_connecting',
  'external_battery_frame',
  'external_battery_gatt',
  'external_battery_scan_device',
  'external_battery_scan_started',
  'external_battery_scan_stopped',
  'external_battery_stopped',
  'external_battery_store',
  'board_probe_can_responders_updated',
  'board_probe_progress',
  'board_probe_started',
  'board_probe_transport_finished',
  'board_probe_transport_probe_started',
  'gatt_subscribing',
  'gps_session_summary',
  'watch_mirror_absent',
  'watch_wearable_unavailable',
])

const WARNING_EVENTS = new Set([
  'board_probe_cancelled',
  'external_battery_connect_refused',
  'external_battery_reply_missed',
  'board_probe_connect_retry',
  'board_probe_disconnected_mid_detection',
  'gps_fix_stale',
  'gps_updates_stopped',
  'watch_mirror_launch_skipped',
])

const BAD_EVENTS = new Set([
  'ble_connect_failed',
  'ble_disconnected_unexpectedly',
  'board_probe_failed',
  'config_decode_failed',
  'external_battery_failed',
  'external_battery_scan_failed',
  'gps_provider_error',
  'gps_start_denied',
  'profile_push_failed',
  'board_ready_timeout',
  'reconnect_scan_failed',
  'reconnect_scan_start_failed',
  'reconnect_scan_timeout',
  'connect_phase_timeout',
  'telemetry_parse_failed',
  'telemetry_polling_unavailable',
  'telemetry_stale',
  'watch_frame_send_failed',
  'watch_frame_no_nodes',
  'watch_nodes_lookup_failed',
  'watch_mirror_launch_failed',
])

function getEventColor(eventName: string): ThemeColor {
  if (GOOD_EVENTS.has(eventName)) return theme.palette.green.color
  if (INFO_EVENTS.has(eventName)) return theme.status.info.color
  if (WARNING_EVENTS.has(eventName)) return theme.palette.yellow.color
  if (BAD_EVENTS.has(eventName)) return theme.status.error.color
  return theme.palette.yellow.color
}

function formatProperties(json: string): string {
  try {
    return JSON.stringify(JSON.parse(json), null, 2)
  } catch {
    return json
  }
}

interface EventItemProps {
  event: LocalDiagnosticEvent
  expanded: boolean
  onToggle: (id: number) => void
}

function EventItem({ event, expanded, onToggle }: EventItemProps) {
  const styles = useStyles()
  const { timeFormat, dateFormat } = useUserPreferences()
  const time = formatClock(event.occurredAtMs, true, timeFormat)
  const meta = [event.operation, event.phase].filter(Boolean).join(' · ')
  const dotColor = getEventColor(event.eventName)

  return (
    <Touchable style={styles.eventRow} onPress={() => onToggle(event.id)}>
      <View style={styles.eventHeader}>
        <View style={[styles.dot, { backgroundColor: dotColor }]} />
        <Text variant="caption" tone="muted" style={styles.eventTime}>
          {time}
        </Text>
        <Text
          variant="detail"
          weight="600"
          style={styles.eventName}
          numberOfLines={expanded ? undefined : 1}
        >
          {event.eventName}
        </Text>
      </View>
      {meta ? (
        <Text variant="caption" tone="muted">
          {meta}
        </Text>
      ) : null}
      {event.message ? (
        <Text variant="hint" tone="secondary" numberOfLines={expanded ? undefined : 1}>
          {event.message}
        </Text>
      ) : null}
      {expanded ? (
        <View style={styles.eventExpanded}>
          <Text variant="hint" tone="muted" weight="700" style={styles.fieldLabel}>
            timestamp
          </Text>
          <Text variant="body" style={styles.fieldValue} selectable>
            {formatDateTime(event.occurredAtMs, timeFormat, dateFormat)}
          </Text>
          {event.boardId ? (
            <>
              <Text
                variant="hint"
                tone="muted"
                weight="700"
                style={[styles.fieldLabel, styles.fieldGap]}
              >
                boardId
              </Text>
              <Text variant="body" style={styles.fieldValue} selectable>
                {event.boardId}
              </Text>
            </>
          ) : null}
          <Text
            variant="hint"
            tone="muted"
            weight="700"
            style={[styles.fieldLabel, styles.fieldGap]}
          >
            properties
          </Text>
          <Text variant="caption" mono selectable>
            {formatProperties(event.propertiesJson)}
          </Text>
        </View>
      ) : null}
    </Touchable>
  )
}

export function DiagnosticEventsScreen() {
  const styles = useStyles()
  const navigation = useNavigation()
  const [events, setEvents] = useState<LocalDiagnosticEvent[]>([])
  const { run, pendingKeys, error } = useAsyncAction<'load' | 'clear'>()
  const loading = pendingKeys.includes('load')
  const clearing = pendingKeys.includes('clear')
  const { share, sharing, shareError } = useShareEventLog(installedAppVersion())
  const [clearConfirmVisible, setClearConfirmVisible] = useState(false)
  const [hasMore, setHasMore] = useState(true)
  const [expandedId, setExpandedId] = useState<number | null>(null)

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <View style={styles.headerActions}>
          <IconButton
            icon={ExportIcon}
            disabled={events.length === 0}
            loading={sharing}
            onPress={() => void share()}
            accessibilityLabel="Share event log"
            testID="event-log-share"
          />
          <IconButton
            icon={TrashIcon}
            destructive
            disabled={events.length === 0}
            loading={clearing}
            onPress={() => setClearConfirmVisible(true)}
          />
        </View>
      ),
    })
  }, [clearing, events.length, navigation, share, sharing, styles])

  const loadPage = useCallback(
    (loaded: readonly LocalDiagnosticEvent[]) =>
      run(
        async () => {
          const page = await olderEvents(loaded, PAGE_SIZE)
          setHasMore(page.hasMore)
          setEvents([...loaded, ...page.events])
        },
        'Could not load the event log',
        'load',
      ),
    [run],
  )

  useEffect(() => {
    void loadPage([])
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only; loadPage is stable
  }, [])

  const loadMore = useCallback(() => {
    if (!hasMore || events.length === 0) return
    void loadPage(events)
  }, [hasMore, events, loadPage])

  const refresh = useCallback(() => {
    setExpandedId(null)
    void loadPage([])
  }, [loadPage])

  const toggleExpand = useCallback((id: number) => {
    setExpandedId((prev) => (prev === id ? null : id))
  }, [])

  const clearEvents = () => {
    setClearConfirmVisible(false)
    void run(
      async () => {
        await clearDiagnosticEvents()
        setEvents([])
        setExpandedId(null)
        setHasMore(false)
      },
      'Could not clear the event log',
      'clear',
    )
  }

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<LocalDiagnosticEvent>) => (
      <EventItem event={item} expanded={expandedId === item.id} onToggle={toggleExpand} />
    ),
    [expandedId, toggleExpand],
  )

  const keyExtractor = useCallback((item: LocalDiagnosticEvent) => String(item.id), [])

  return (
    <Page scroll={false}>
      <PageFlatList
        contentContainerStyle={styles.content}
        ListHeaderComponent={
          <>
            <IconHero
              icons={EVENT_LOG_ICONS}
              description="Browse locally persisted diagnostic events."
            />
            <InlineError message={shareError ?? error} align="center" style={styles.error} />
          </>
        }
        data={events}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        onEndReached={loadMore}
        onEndReachedThreshold={0.4}
        onRefresh={refresh}
        refreshing={loading && events.length === 0}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListEmptyComponent={
          loading ? null : (
            <Card padding="md">
              <Text variant="body" tone="muted">
                No local diagnostic events
              </Text>
            </Card>
          )
        }
        ListFooterComponent={
          loading && events.length > 0 ? (
            <ActivityIndicator color={theme.neutral.textMuted} style={styles.footer} />
          ) : !hasMore && events.length > 0 ? (
            <Text variant="hint" tone="dim" style={styles.footerText}>
              End of log
            </Text>
          ) : null
        }
      />
      <ConfirmModal
        visible={clearConfirmVisible}
        title="Clear event log"
        message="Delete all local diagnostic events?"
        confirmLabel="Clear"
        destructive
        onConfirm={clearEvents}
        onCancel={() => setClearConfirmVisible(false)}
      />
    </Page>
  )
}

const useStyles = createThemedStyles((t) => ({
  headerActions: {
    flexDirection: 'row',
    gap: theme.space.sm,
    marginRight: theme.space.xs,
  },
  error: { paddingBottom: theme.space.md },
  content: {
    padding: theme.space.md,
  },
  separator: {
    height: theme.space.xs,
  },
  footer: {
    paddingVertical: theme.space.lg,
  },
  footerText: {
    textAlign: 'center',
    paddingVertical: theme.space.lg,
  },
  eventRow: {
    backgroundColor: t.neutral.surface,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: t.neutral.border,
    padding: theme.space.md,
    gap: 2,
  },
  eventHeader: {
    flexDirection: 'row',
    gap: theme.space.sm,
    alignItems: 'center',
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: theme.radius.pill,
    flexShrink: 0,
  },
  eventTime: {
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  eventName: {
    flex: 1,
  },
  eventExpanded: {
    marginTop: theme.space.sm,
    paddingTop: theme.space.sm,
    borderTopWidth: 1,
    borderTopColor: t.neutral.border,
    gap: 2,
  },
  fieldLabel: {
    textTransform: 'uppercase',
  },
  fieldGap: {
    marginTop: 6,
  },
  fieldValue: {
    fontVariant: ['tabular-nums'],
  },
}))
