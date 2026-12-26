import { memo, useCallback, useMemo, type ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import type { SharedValue } from 'react-native-reanimated'
import {
  ArrowCounterClockwiseIcon,
  ClockCounterClockwiseIcon,
  ClockIcon,
  DotsThreeIcon,
  ListChecksIcon,
  WarningIcon,
  type Icon,
} from 'phosphor-react-native'

import { Banner } from '@/components/base/Banner'
import { Button } from '@/components/base/Button'
import { IconButton } from '@/components/base/IconButton'
import { Placeholder } from '@/components/base/Placeholder'
import { Text } from '@/components/base/Text'
import { FloatingAction } from '@/components/controls/FloatingAction'
import { PillSelector, PillSelectorItem } from '@/components/controls/PillSelector'
import { SwipeTabPager } from '@/components/controls/SwipeTabPager'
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

export function BoardConfigHeaderActions({
  onOpenHistory,
  onOpenOptions,
}: {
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
      <IconButton
        icon={DotsThreeIcon}
        onPress={onOpenOptions}
        accessibilityLabel="Board config options"
        testID="board-config-options-button"
      />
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
      onRequestClose={onDismiss}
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
      <SettingsCard>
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
  onDiscard,
  onReview,
}: {
  pendingCount: number
  riskyPendingCount: number
  saving: boolean
  reviewDisabled?: boolean
  onDiscard: () => void
  onReview: () => void
}) {
  return (
    <FloatingAction testID="board-config-pending-bar">
      <Button
        label="Discard"
        icon={ArrowCounterClockwiseIcon}
        variant="secondary"
        disabled={saving}
        onPress={onDiscard}
        testID="board-config-discard"
      />
      <Button
        label={`Review ${pendingCount} ${pendingCount === 1 ? 'change' : 'changes'}`}
        icon={riskyPendingCount > 0 ? WarningIcon : ListChecksIcon}
        accent={theme.status.warning.color}
        disabled={saving || reviewDisabled}
        onPress={onReview}
        testID="board-config-review"
      />
    </FloatingAction>
  )
}

export const BoardConfigTabBar = memo(function BoardConfigTabBar({
  tabs,
  activeId,
  scrollProgress,
  onSelect,
}: {
  tabs: readonly { id: string; label: string }[]
  activeId: string
  scrollProgress?: SharedValue<number>
  onSelect: (tabId: string) => void
}) {
  const { bg } = useResolvedNeutralColors()
  return (
    <View style={[styles.tabs, { backgroundColor: bg }]}>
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
      return (
        <Text variant="body" tone="secondary" style={styles.noResults}>
          {emptySearchMessage}
        </Text>
      )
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
    return (
      <Text variant="body" tone="secondary" style={styles.noResults}>
        {emptySearchMessage}
      </Text>
    )
  }
  return fallbackSearchResults.map((group) =>
    renderReadOnlyGroup(group, boardConfigTabIcon(group.tabId)),
  )
}

export function BoardConfigActiveTabBody({
  schemaTabs,
  fallbackTabs,
  activeTabId,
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
  schemaTabs: readonly BoardConfigSchemaTab[] | null
  fallbackTabs: readonly { id: string; groups: BoardConfigGroup[] }[] | null
  activeTabId: string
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
    <SwipeTabPager
      tabIds={tabIds}
      activeTabId={activeTabId}
      progress={scrollProgress}
      onSelectTabId={onSelectTabId}
      renderTab={renderTab}
    />
  )
}

const styles = StyleSheet.create({
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  tabs: { paddingVertical: 2 },
  noResults: { textAlign: 'center' },
  schemaSections: { gap: 18 },
  schemaSection: { gap: 6 },
})
