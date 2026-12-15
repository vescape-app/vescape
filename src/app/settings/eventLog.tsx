import { formatClock, formatDateTime } from '@/helpers/time'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  View,
  type ListRenderItemInfo,
} from 'react-native'
import { Text } from '@/components/base/Text'
import { useNavigation } from 'expo-router'
import { ExportIcon, ListIcon, TrashIcon } from 'phosphor-react-native'
import { clearDiagnosticEvents, type LocalDiagnosticEvent } from 'vescape-core'

import { ConfirmModal } from '@/components/modals/ConfirmModal'
import { IconButton } from '@/components/base/IconButton'
import { IconHero } from '@/components/settings/IconHero'
import { theme, type ThemeColor } from '@/constants/theme'
import { olderEvents } from '@/modules/diagnostics/lib/eventLog'
import { shareEventLog } from '@/modules/diagnostics/lib/shareEventLog'
import { installedAppVersion } from '@/modules/profile/lib/installedAppVersion'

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
  const { timeFormat, dateFormat } = useUserPreferences()
  const time = formatClock(event.occurredAtMs, true, timeFormat)
  const meta = [event.operation, event.phase].filter(Boolean).join(' · ')
  const dotColor = getEventColor(event.eventName)

  return (
    <Pressable style={styles.eventRow} onPress={() => onToggle(event.id)}>
      <View style={styles.eventHeader}>
        <View style={[styles.dot, { backgroundColor: dotColor }]} />
        <Text style={styles.eventTime}>{time}</Text>
        <Text style={styles.eventName} numberOfLines={expanded ? undefined : 1}>
          {event.eventName}
        </Text>
      </View>
      {meta ? <Text style={styles.eventMeta}>{meta}</Text> : null}
      {event.message ? (
        <Text style={styles.eventMessage} numberOfLines={expanded ? undefined : 1}>
          {event.message}
        </Text>
      ) : null}
      {expanded ? (
        <View style={styles.eventExpanded}>
          <Text style={styles.fieldLabel}>timestamp</Text>
          <Text style={styles.fieldValue} selectable>
            {formatDateTime(event.occurredAtMs, timeFormat, dateFormat)}
          </Text>
          {event.boardId ? (
            <>
              <Text style={[styles.fieldLabel, styles.fieldGap]}>boardId</Text>
              <Text style={styles.fieldValue} selectable>
                {event.boardId}
              </Text>
            </>
          ) : null}
          <Text style={[styles.fieldLabel, styles.fieldGap]}>properties</Text>
          <Text style={styles.eventJson} selectable>
            {formatProperties(event.propertiesJson)}
          </Text>
        </View>
      ) : null}
    </Pressable>
  )
}

export default function DiagnosticEventsScreen() {
  const navigation = useNavigation()
  const [events, setEvents] = useState<LocalDiagnosticEvent[]>([])
  const [loading, setLoading] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [shareError, setShareError] = useState<string | null>(null)
  const [clearConfirmVisible, setClearConfirmVisible] = useState(false)
  const [hasMore, setHasMore] = useState(true)
  const [expandedId, setExpandedId] = useState<number | null>(null)
  const loadingRef = useRef(false)

  const share = useCallback(async () => {
    setSharing(true)
    setShareError(null)
    try {
      await shareEventLog(installedAppVersion())
    } catch (cause) {
      setShareError(cause instanceof Error ? cause.message : 'Could not share the event log')
    } finally {
      setSharing(false)
    }
  }, [])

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
  }, [clearing, events.length, navigation, share, sharing])

  const loadPage = useCallback(async (loaded: readonly LocalDiagnosticEvent[]) => {
    if (loadingRef.current) return
    loadingRef.current = true
    setLoading(true)
    try {
      const page = await olderEvents(loaded, PAGE_SIZE)
      setHasMore(page.hasMore)
      setEvents([...loaded, ...page.events])
    } finally {
      setLoading(false)
      loadingRef.current = false
    }
  }, [])

  useEffect(() => {
    void loadPage([])
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only; loadPage is stable
  }, [])

  const loadMore = useCallback(() => {
    if (!hasMore || loadingRef.current || events.length === 0) return
    void loadPage(events)
  }, [hasMore, events, loadPage])

  const refresh = useCallback(() => {
    setExpandedId(null)
    void loadPage([])
  }, [loadPage])

  const toggleExpand = useCallback((id: number) => {
    setExpandedId((prev) => (prev === id ? null : id))
  }, [])

  const clearEvents = useCallback(async () => {
    setClearConfirmVisible(false)
    setClearing(true)
    try {
      await clearDiagnosticEvents()
      setEvents([])
      setExpandedId(null)
      setHasMore(false)
    } finally {
      setClearing(false)
    }
  }, [])

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<LocalDiagnosticEvent>) => (
      <EventItem event={item} expanded={expandedId === item.id} onToggle={toggleExpand} />
    ),
    [expandedId, toggleExpand],
  )

  const keyExtractor = useCallback((item: LocalDiagnosticEvent) => String(item.id), [])

  return (
    <>
      <FlatList
        style={styles.list}
        contentContainerStyle={styles.content}
        ListHeaderComponent={
          <>
            <IconHero icon={ListIcon} description="Browse locally persisted diagnostic events." />
            {shareError ? <Text style={styles.shareError}>{shareError}</Text> : null}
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
            <View style={styles.emptyCard}>
              <Text style={styles.emptyText}>No local diagnostic events</Text>
            </View>
          )
        }
        ListFooterComponent={
          loading && events.length > 0 ? (
            <ActivityIndicator color={theme.neutral.textMuted} style={styles.footer} />
          ) : !hasMore && events.length > 0 ? (
            <Text style={styles.footerText}>— end —</Text>
          ) : null
        }
      />
      <ConfirmModal
        visible={clearConfirmVisible}
        title="Clear event log"
        message="Delete all local diagnostic events?"
        confirmLabel="Clear"
        destructive
        onConfirm={() => void clearEvents()}
        onCancel={() => setClearConfirmVisible(false)}
      />
    </>
  )
}

const styles = StyleSheet.create({
  headerActions: {
    flexDirection: 'row',
    gap: 8,
    marginRight: 4,
  },
  shareError: {
    color: theme.status.error.text,
    fontSize: 13,
    textAlign: 'center',
    paddingBottom: 12,
  },
  list: {
    flex: 1,
    backgroundColor: theme.neutral.bg,
  },
  content: {
    padding: 12,
  },
  separator: {
    height: 4,
  },
  emptyCard: {
    backgroundColor: theme.neutral.surfaceDeep,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.neutral.border,
    padding: 14,
  },
  emptyText: {
    color: theme.neutral.textMuted,
    fontSize: 14,
  },
  footer: {
    paddingVertical: 16,
  },
  footerText: {
    color: theme.neutral.border,
    fontSize: 12,
    textAlign: 'center',
    paddingVertical: 16,
  },
  eventRow: {
    backgroundColor: theme.neutral.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.neutral.border,
    padding: 10,
    gap: 2,
  },
  eventHeader: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    flexShrink: 0,
  },
  eventTime: {
    color: theme.neutral.textMuted,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  eventName: {
    color: theme.neutral.textPrimary,
    fontSize: 13,
    fontWeight: '600',
    flex: 1,
  },
  eventMeta: {
    color: theme.neutral.textMuted,
    fontSize: 11,
  },
  eventMessage: {
    color: theme.neutral.textSecondary,
    fontSize: 12,
  },
  eventExpanded: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: theme.neutral.border,
    gap: 2,
  },
  fieldLabel: {
    color: theme.neutral.textMuted,
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  fieldGap: {
    marginTop: 6,
  },
  fieldValue: {
    color: theme.neutral.textPrimary,
    fontSize: 14,
    fontVariant: ['tabular-nums'],
  },
  eventJson: {
    color: theme.neutral.textPrimary,
    fontSize: 11,
    fontFamily: 'monospace',
  },
})
