import { memo, useCallback, useMemo, type ReactNode, type RefObject } from 'react'
import { StyleSheet, View } from 'react-native'
import type { SharedValue } from 'react-native-reanimated'
import {
  ClockCounterClockwiseIcon,
  ClockIcon,
  DotsThreeIcon,
  InfoIcon,
  type Icon,
} from 'phosphor-react-native'

import { Banner } from '@/components/base/Banner'
import { Button } from '@/components/base/Button'
import { IconButton } from '@/components/base/IconButton'
import { Placeholder } from '@/components/base/Placeholder'
import { Text } from '@/components/base/Text'
import { PillSelector, PillSelectorItem } from '@/components/controls/PillSelector'
import { InfoModal } from '@/components/modals/InfoModal'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { BoardConfigFieldEditor } from '@/modules/board/components/BoardConfigFieldEditor'
import {
  boardConfigTabColor,
  boardConfigTabIcon,
} from '@/modules/board/constants/boardConfigTabIcons'
import type { BoardConfigGroup } from '@/modules/board/constants/boardConfigTabs'
import { buildBoardConfigFieldInfo } from '@/modules/board/lib/boardConfigChangeset'
import type {
  BoardConfigSchemaRefloatTab,
  BoardConfigSchemaSection,
  BoardConfigSchemaTab,
  SchemaBoardConfigSearchResult,
} from '@/modules/board/lib/boardConfigSchemaGroups'
import { RECENT_TAB_ID } from '@/modules/board/lib/recentBoardConfigFields'
import type { ResolvedBoardConfigField } from '@/modules/board/lib/refloatFieldOverlay'
import type { searchBoardConfig } from '@/modules/board/lib/searchBoardConfig'
import { BoardConfigPager } from '@/screens/board-config/BoardConfigPager'

export function BoardConfigHeaderActions({
  optionsAnchorRef,
  onOpenHistory,
  onOpenOptions,
}: {
  optionsAnchorRef: RefObject<View | null>
  onOpenHistory: () => void
  onOpenOptions: () => void
}) {
  return (
    <View style={styles.headerActions}>
      <IconButton
        icon={ClockCounterClockwiseIcon}
        onPress={onOpenHistory}
        accessibilityLabel="Config history"
        testID="board-config-history-button"
      />
      <View ref={optionsAnchorRef} collapsable={false}>
        <IconButton
          icon={DotsThreeIcon}
          onPress={onOpenOptions}
          accessibilityLabel="Board config options"
          testID="board-config-options-button"
        />
      </View>
    </View>
  )
}

export function BoardConfigReadInfo({
  refloatReadTime,
  motorReadTime,
  showOfflineHint = false,
}: {
  refloatReadTime: string | null
  motorReadTime: string | null
  showOfflineHint?: boolean
}) {
  const summary =
    refloatReadTime && refloatReadTime === motorReadTime
      ? `Config read ${refloatReadTime}`
      : [
          refloatReadTime ? `Refloat ${refloatReadTime}` : 'No Refloat config',
          motorReadTime ? `Motor ${motorReadTime}` : 'No motor config',
        ].join(' · ')
  return (
    <View style={styles.readInfo}>
      <Text style={styles.readTime}>{summary}</Text>
      {showOfflineHint ? (
        <View style={styles.offlineHintRow}>
          <InfoIcon size={13} color={theme.palette.orange.color} weight="fill" />
          <Text style={styles.offlineHint}>Connect to board to edit config</Text>
        </View>
      ) : null}
    </View>
  )
}

export function BoardConfigStatusBanners({
  xmlError,
  xmlNotice,
}: {
  xmlError: string | null
  xmlNotice: string | null
}) {
  if (!xmlError && !xmlNotice) return null
  return (
    <>
      {xmlError ? <Banner variant="error" message={xmlError} /> : null}
      {xmlNotice ? <Banner variant="info" message={xmlNotice} /> : null}
    </>
  )
}

export function BoardConfigFieldInfoModal({
  field,
  refloatBaseVersion,
  onDismiss,
}: {
  field: ResolvedBoardConfigField | null
  refloatBaseVersion?: string | null
  onDismiss: () => void
}) {
  const info = field ? buildBoardConfigFieldInfo(field, refloatBaseVersion) : null
  return (
    <InfoModal
      visible={info !== null}
      title={info?.title ?? ''}
      message={info?.message ?? ''}
      variant={info?.variant ?? 'info'}
      onDismiss={onDismiss}
    />
  )
}

export const BoardConfigSchemaTabBody = memo(function BoardConfigSchemaTabBody({
  tab,
  pendingChanges,
  refloatBaseVersion,
  disabled,
  revisionsLoading = false,
  onFieldChange,
  onResetField,
  onFieldInfoPress,
}: {
  tab: BoardConfigSchemaRefloatTab
  pendingChanges: Record<string, number | boolean>
  refloatBaseVersion?: string | null
  disabled: boolean
  revisionsLoading?: boolean
  onFieldChange: (fieldId: string, nextValue: number | boolean) => void
  onResetField: (fieldId: string) => void
  onFieldInfoPress?: (field: ResolvedBoardConfigField) => void
}) {
  if (tab.id === RECENT_TAB_ID && tab.sections.length === 0) {
    if (revisionsLoading) return null
    return (
      <Placeholder
        compact
        icon={ClockIcon}
        title="No recent changes"
        description="Settings you change on this board will show up here for quick access."
      />
    )
  }
  return (
    <View key={tab.id} style={styles.schemaSections}>
      {tab.readOnly ? (
        <Banner
          variant="info"
          message="Internal metadata fields are read-only and cannot be edited."
        />
      ) : null}
      {tab.sections.map((section) => (
        <BoardConfigSchemaSectionCard
          key={section.id}
          section={section}
          pendingChanges={pendingChanges}
          refloatBaseVersion={refloatBaseVersion}
          disabled={disabled}
          showDescription
          onFieldChange={onFieldChange}
          onResetField={onResetField}
          onFieldInfoPress={onFieldInfoPress}
        />
      ))}
    </View>
  )
})

export function BoardConfigSchemaSectionCard({
  section,
  titleIcon,
  pendingChanges,
  refloatBaseVersion,
  disabled = false,
  showDescription,
  onFieldChange,
  onResetField,
  onFieldInfoPress,
}: {
  section: BoardConfigSchemaSection
  titleIcon?: Icon
  pendingChanges: Record<string, number | boolean>
  refloatBaseVersion?: string | null
  disabled?: boolean
  showDescription: boolean
  onFieldChange: (fieldId: string, nextValue: number | boolean) => void
  onResetField: (fieldId: string) => void
  onFieldInfoPress?: (field: ResolvedBoardConfigField) => void
}) {
  return (
    <View style={styles.schemaSection}>
      <SettingsSectionTitle icon={titleIcon}>{section.title}</SettingsSectionTitle>
      <SettingsCard separatorInset={14}>
        {section.fields.map((field) => {
          const isModified = field.id in pendingChanges
          const effectiveValue = isModified ? pendingChanges[field.id]! : field.value
          return (
            <BoardConfigFieldEditor
              key={field.id}
              field={field}
              value={effectiveValue}
              isModified={isModified}
              disabled={disabled}
              refloatBaseVersion={refloatBaseVersion}
              showDescription={showDescription}
              onChange={onFieldChange}
              onReset={onResetField}
              onInfoPress={onFieldInfoPress}
            />
          )
        })}
      </SettingsCard>
    </View>
  )
}

export function BoardConfigPendingBar({
  pendingCount,
  riskyPendingCount,
  saving,
  reviewDisabled = false,
  bottomInset,
  onDiscard,
  onReview,
}: {
  pendingCount: number
  riskyPendingCount: number
  saving: boolean
  reviewDisabled?: boolean
  bottomInset: number
  onDiscard: () => void
  onReview: () => void
}) {
  const neutral = useResolvedNeutralColors()
  return (
    <View
      style={[
        styles.pendingBar,
        {
          backgroundColor: neutral.surfaceDeep,
          borderTopColor: neutral.border,
          paddingBottom: Math.max(12, bottomInset + 8),
        },
      ]}
      testID="board-config-pending-bar"
    >
      <View style={styles.pendingMeta}>
        <Text style={styles.pendingCount}>
          {`${pendingCount} pending ${pendingCount === 1 ? 'change' : 'changes'}`}
        </Text>
        {riskyPendingCount > 0 ? (
          <Text style={styles.pendingRisky}>{`${riskyPendingCount} safety-sensitive`}</Text>
        ) : null}
      </View>
      <View style={styles.pendingActions}>
        <Button
          label="Discard"
          variant="secondary"
          disabled={saving}
          onPress={onDiscard}
          testID="board-config-discard"
        />
        <Button
          label="Review"
          variant="primary"
          disabled={saving || reviewDisabled}
          onPress={onReview}
          testID="board-config-review"
        />
      </View>
    </View>
  )
}

export const BoardConfigTabBar = memo(function BoardConfigTabBar({
  tabs,
  activeId,
  scrollProgress,
  onSelect,
}: {
  tabs: ReadonlyArray<{ id: string; label: string }>
  activeId: string
  scrollProgress?: SharedValue<number>
  onSelect: (tabId: string) => void
}) {
  return (
    <View style={styles.tabs}>
      <PillSelector
        activeId={activeId}
        progress={scrollProgress}
        showFullLabel
        dynamicWidth
        centerActive
        variant="lightTabs"
      >
        {tabs.map((tab) => (
          <PillSelectorItem
            key={tab.id}
            id={tab.id}
            label={tab.label}
            icon={boardConfigTabIcon(tab.id)}
            color={boardConfigTabColor(tab.id)}
            onPress={() => onSelect(tab.id)}
            testID={`board-config-tab-${tab.id}`}
          />
        ))}
      </PillSelector>
    </View>
  )
})

export function BoardConfigSearchBody({
  hasSchema,
  schemaSearchResults,
  fallbackSearchResults,
  emptySearchMessage,
  pendingChanges,
  refloatBaseVersion,
  canEdit,
  onFieldChange,
  onResetField,
  onFieldInfoPress,
  renderReadOnlyGroup,
}: {
  hasSchema: boolean
  schemaSearchResults: SchemaBoardConfigSearchResult[]
  fallbackSearchResults: ReturnType<typeof searchBoardConfig>
  emptySearchMessage: string
  pendingChanges: Record<string, number | boolean>
  refloatBaseVersion?: string | null
  canEdit: boolean
  onFieldChange: (fieldId: string, nextValue: number | boolean) => void
  onResetField: (fieldId: string) => void
  onFieldInfoPress: (field: ResolvedBoardConfigField) => void
  renderReadOnlyGroup: (group: BoardConfigGroup, titleIcon?: Icon) => ReactNode
}) {
  if (hasSchema) {
    if (schemaSearchResults.length === 0) {
      return <Text style={styles.noResults}>{emptySearchMessage}</Text>
    }
    return schemaSearchResults.map((result) => {
      const titleIcon = boardConfigTabIcon(result.tabId)
      return result.kind === 'schema' && result.fields ? (
        <BoardConfigSchemaSectionCard
          key={result.key}
          section={{ id: result.key, title: result.title, fields: result.fields }}
          titleIcon={titleIcon}
          pendingChanges={pendingChanges}
          refloatBaseVersion={refloatBaseVersion}
          disabled={!canEdit}
          showDescription
          onFieldChange={onFieldChange}
          onResetField={onResetField}
          onFieldInfoPress={onFieldInfoPress}
        />
      ) : result.rows ? (
        renderReadOnlyGroup({ title: result.title, source: 'motor', rows: result.rows }, titleIcon)
      ) : null
    })
  }
  if (fallbackSearchResults.length === 0) {
    return <Text style={styles.noResults}>{emptySearchMessage}</Text>
  }
  return fallbackSearchResults.map((group) =>
    renderReadOnlyGroup(group, boardConfigTabIcon(group.tabId)),
  )
}

export function BoardConfigActiveTabBody({
  schemaTabs,
  fallbackTabs,
  activeTabId,
  mountedTabIds,
  scrollProgress,
  onSelectTabId,
  pendingChanges,
  refloatBaseVersion,
  canEdit,
  revisionsLoading,
  onFieldChange,
  onResetField,
  onFieldInfoPress,
  renderMotorGroupsWithCollapse,
}: {
  schemaTabs: ReadonlyArray<BoardConfigSchemaTab> | null
  fallbackTabs: ReadonlyArray<{ id: string; groups: BoardConfigGroup[] }> | null
  activeTabId: string
  mountedTabIds: ReadonlyArray<string>
  scrollProgress: SharedValue<number>
  onSelectTabId: (tabId: string) => void
  pendingChanges: Record<string, number | boolean>
  refloatBaseVersion?: string | null
  canEdit: boolean
  revisionsLoading?: boolean
  onFieldChange: (fieldId: string, nextValue: number | boolean) => void
  onResetField: (fieldId: string) => void
  onFieldInfoPress: (field: ResolvedBoardConfigField) => void
  renderMotorGroupsWithCollapse: (groups: BoardConfigGroup[], tabKey: string) => ReactNode
}) {
  const tabIds = useMemo(() => {
    if (schemaTabs) return schemaTabs.map((tab) => tab.id)
    if (fallbackTabs) return fallbackTabs.map((tab) => tab.id)
    return []
  }, [schemaTabs, fallbackTabs])

  const renderTab = useCallback(
    (tabId: string) => {
      if (schemaTabs) {
        const tab = schemaTabs.find((item) => item.id === tabId)
        if (!tab) return null
        return tab.kind === 'motor' ? (
          renderMotorGroupsWithCollapse(tab.groups, tab.id)
        ) : (
          <BoardConfigSchemaTabBody
            tab={tab}
            pendingChanges={pendingChanges}
            refloatBaseVersion={refloatBaseVersion}
            disabled={!canEdit}
            revisionsLoading={revisionsLoading}
            onFieldChange={onFieldChange}
            onResetField={onResetField}
            onFieldInfoPress={onFieldInfoPress}
          />
        )
      }
      if (fallbackTabs) {
        const tab = fallbackTabs.find((item) => item.id === tabId)
        if (!tab) return null
        return renderMotorGroupsWithCollapse(tab.groups, tab.id)
      }
      return null
    },
    [
      schemaTabs,
      fallbackTabs,
      renderMotorGroupsWithCollapse,
      pendingChanges,
      refloatBaseVersion,
      canEdit,
      revisionsLoading,
      onFieldChange,
      onResetField,
      onFieldInfoPress,
    ],
  )

  if (tabIds.length === 0) return null

  return (
    <BoardConfigPager
      tabIds={tabIds}
      activeTabId={activeTabId}
      mountedTabIds={mountedTabIds}
      scrollProgress={scrollProgress}
      onSelectTabId={onSelectTabId}
      renderTab={renderTab}
    />
  )
}

const styles = StyleSheet.create({
  tabs: { backgroundColor: theme.neutral.bg, paddingVertical: 2 },
  noResults: { color: theme.neutral.textSecondary, fontSize: 14, textAlign: 'center' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  schemaSections: { gap: 18 },
  schemaSection: { gap: 6 },
  pendingBar: {
    borderTopWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  pendingMeta: {
    flex: 1,
    gap: 2,
  },
  pendingCount: {
    color: theme.neutral.textPrimary,
    fontSize: 14,
    fontWeight: '700',
  },
  pendingRisky: {
    color: theme.status.warning.text,
    fontSize: 12,
    fontWeight: '600',
  },
  pendingActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  readInfo: { alignItems: 'center', gap: 6 },
  readTime: { color: theme.neutral.textMuted, fontSize: 12, textAlign: 'center' },
  offlineHintRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  offlineHint: { color: theme.palette.orange.text, fontSize: 12, fontWeight: '500' },
})
