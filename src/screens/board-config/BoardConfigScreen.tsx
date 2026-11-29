import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { StyleSheet, View } from 'react-native'
import { useSharedValue } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { router, useLocalSearchParams, useNavigation } from 'expo-router'
import {
  CaretDownIcon,
  CaretUpIcon,
  GearSixIcon,
  WrenchIcon,
  type Icon,
} from 'phosphor-react-native'
import { getBoardConfigRevisions, type BoardConfigRevision } from 'vescape-core'

import { Button } from '@/components/base/Button'
import { PageScrollView } from '@/components/base/PageScrollView'
import { SearchInput } from '@/components/forms/SearchInput'
import { EdgeDrawer } from '@/components/overlays/EdgeDrawer'
import { IconHero } from '@/components/settings/IconHero'
import { theme } from '@/constants/theme'
import { fmtTimeAgo } from '@/helpers/format'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { BoardConfigOptionsSheet } from '@/modules/board/components/BoardConfigOptionsSheet'
import { BoardConfigReviewModal } from '@/modules/board/components/BoardConfigReviewModal'
import { BoardConfigSection } from '@/modules/board/components/BoardConfigSection'
import type { BoardConfigGroup } from '@/modules/board/constants/boardConfigTabs'
import {
  buildBoardConfigReviewEntries,
  hasPendingBoardConfigChange,
} from '@/modules/board/lib/boardConfigChangeset'
import {
  deriveBoardConfigTabsFromSchema,
  searchSchemaBoardConfig,
  type BoardConfigSchemaTab,
} from '@/modules/board/lib/boardConfigSchemaGroups'
import {
  buildRecentBoardConfigTab,
  insertRecentBoardConfigTab,
} from '@/modules/board/lib/recentBoardConfigFields'
import type { ResolvedBoardConfigField } from '@/modules/board/lib/refloatFieldOverlay'
import { searchBoardConfig } from '@/modules/board/lib/searchBoardConfig'
import { splitConfigGroups } from '@/modules/board/lib/splitConfigGroups'
import {
  useBoardConfigFields,
  useBoardConfigValuesStore,
} from '@/modules/board/store/boardConfigValuesStore'
import { useBoardStore } from '@/modules/board/store/boardStore'
import {
  useMotorConfigFields,
  useMotorConfigValuesStore,
} from '@/modules/board/store/motorConfigValuesStore'
import { routes } from '@/navigation/routes'
import { boardConfigTabs } from '@/screens/board-config/boardConfigGroups'
import {
  BoardConfigActiveTabBody,
  BoardConfigFieldInfoModal,
  BoardConfigHeaderActions,
  BoardConfigPendingBar,
  BoardConfigReadInfo,
  BoardConfigSearchBody,
  BoardConfigStatusBanners,
  BoardConfigTabBar,
} from '@/screens/board-config/BoardConfigSchemaParts'
import {
  applyReviewedBoardConfigChangeset,
  resolveReviewModalState,
  useBoardConfigXmlTransfer,
} from '@/screens/board-config/useBoardConfigXmlTransfer'

type FallbackTab = ReturnType<typeof boardConfigTabs>[number]

function omitPendingKey(
  record: Record<string, number | boolean>,
  keyToRemove: string,
): Record<string, number | boolean> {
  return Object.fromEntries(Object.entries(record).filter(([key]) => key !== keyToRemove))
}

function collectFieldLabels(
  schemaTabs: BoardConfigSchemaTab[] | null,
  fallbackTabs: FallbackTab[] | null,
): Record<string, string> {
  const labels: Record<string, string> = {}
  if (schemaTabs) {
    for (const tab of schemaTabs) {
      if (tab.kind === 'schema') {
        for (const section of tab.sections) {
          for (const field of section.fields) {
            if (!labels[field.id]) labels[field.id] = field.label
          }
        }
      } else {
        for (const group of tab.groups) {
          for (const row of group.rows) {
            if (!labels[row.id]) labels[row.id] = row.label
          }
        }
      }
    }
    return labels
  }
  for (const tab of fallbackTabs ?? []) {
    for (const group of tab.groups) {
      for (const row of group.rows) {
        if (!labels[row.id]) labels[row.id] = row.label
      }
    }
  }
  return labels
}

function resolveActiveTabId(
  activeTab: string | null,
  pillTabs: ReadonlyArray<{ id: string }>,
): string {
  if (activeTab && pillTabs.some((tab) => tab.id === activeTab)) return activeTab
  return pillTabs[0]?.id ?? 'quick'
}

function resolveEmptySearchMessage(hasAnyConfig: boolean, query: string): string {
  return hasAnyConfig
    ? `No config options match “${query.trim()}”.`
    : 'No saved config to search. Connect this board to read it.'
}

function deriveBoardConfigMeta(
  refloat: ReturnType<typeof useBoardConfigFields>,
  motor: ReturnType<typeof useMotorConfigFields>,
) {
  const now = Date.now()
  return {
    refloatReadTime: refloat ? fmtTimeAgo(refloat.capturedAtMs, now) : null,
    motorReadTime: motor ? fmtTimeAgo(motor.capturedAtMs, now) : null,
    schema: refloat?.schema ?? null,
    schemaHash: refloat?.schemaHash ?? null,
    canEdit: refloat?.freshness === 'fresh',
    refloatCapturedAtMs: refloat?.capturedAtMs ?? null,
  }
}

function useRecentBoardConfigRevisions(
  boardId: string | undefined,
  lastCapturedAtMs: number | null,
) {
  const [revisions, setRevisions] = useState<BoardConfigRevision[]>([])
  const [loading, setLoading] = useState(Boolean(boardId))

  useEffect(() => {
    if (!boardId) {
      setRevisions([])
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    void getBoardConfigRevisions(boardId)
      .then((rows) => {
        if (!cancelled) setRevisions(rows)
      })
      .catch(() => {
        if (!cancelled) setRevisions([])
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [boardId, lastCapturedAtMs])

  return { revisions, loading }
}

export default function BoardConfigScreen() {
  const { boardId } = useLocalSearchParams<{ boardId: string }>()
  const navigation = useNavigation()
  const insets = useSafeAreaInsets()
  const { temperatureUnit } = useUserPreferences()

  const [activeTab, setActiveTab] = useState<string | null>(null)
  const [visitedTabIds, setVisitedTabIds] = useState<string[]>([])
  const [expandedTabs, setExpandedTabs] = useState<Set<string>>(() => new Set())
  const [query, setQuery] = useState('')
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [pendingChanges, setPendingChanges] = useState<Record<string, number | boolean>>({})
  const [reviewOpen, setReviewOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [applyError, setApplyError] = useState<string | null>(null)
  const [infoField, setInfoField] = useState<ResolvedBoardConfigField | null>(null)
  const optionsAnchorRef = useRef<View>(null)

  const board = useBoardStore((state) => state.boards.find((item) => item.id === boardId))
  const refloat = useBoardConfigFields(boardId)
  const motor = useMotorConfigFields(boardId)
  const refloatError = useBoardConfigValuesStore((state) => state.error)
  const motorError = useMotorConfigValuesStore((state) => state.error)
  const { refloatReadTime, motorReadTime, schema, schemaHash, canEdit, refloatCapturedAtMs } =
    deriveBoardConfigMeta(refloat, motor)
  const { revisions: recentRevisions, loading: recentRevisionsLoading } =
    useRecentBoardConfigRevisions(boardId, refloatCapturedAtMs)

  useEffect(() => {
    setPendingChanges({})
    setReviewOpen(false)
    setApplyError(null)
    setVisitedTabIds([])
  }, [boardId, schemaHash, refloatCapturedAtMs])

  const handleOpenHistory = useCallback(() => {
    setOptionsOpen(false)
    router.push({ pathname: routes.boardConfigHistory, params: { boardId } })
  }, [boardId])

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <BoardConfigHeaderActions
          optionsAnchorRef={optionsAnchorRef}
          onOpenHistory={handleOpenHistory}
          onOpenOptions={() => setOptionsOpen(true)}
        />
      ),
    })
  }, [handleOpenHistory, navigation])

  const schemaTabs = useMemo(
    () =>
      schema && refloat
        ? deriveBoardConfigTabsFromSchema(schema, refloat.values, motor?.values)
        : null,
    [schema, refloat, motor],
  )

  const displaySchemaTabs = useMemo(() => {
    if (!schemaTabs) return null
    const recentTab = buildRecentBoardConfigTab(schemaTabs, recentRevisions, pendingChanges)
    return insertRecentBoardConfigTab(schemaTabs, recentTab)
  }, [schemaTabs, recentRevisions, pendingChanges])

  const fallbackTabs = useMemo(
    () => (schemaTabs ? null : boardConfigTabs(refloat?.values, motor?.values)),
    [schemaTabs, refloat, motor],
  )

  const pillTabs = useMemo(
    () => displaySchemaTabs ?? fallbackTabs ?? [],
    [displaySchemaTabs, fallbackTabs],
  )
  const resolvedActiveTabId = resolveActiveTabId(activeTab, pillTabs)
  const deferredActiveTabId = useDeferredValue(resolvedActiveTabId)
  const scrollProgress = useSharedValue(0)

  useEffect(() => {
    setVisitedTabIds((prev) =>
      prev.includes(deferredActiveTabId) ? prev : [...prev, deferredActiveTabId],
    )
    const activeIndex = pillTabs.findIndex((tab) => tab.id === deferredActiveTabId)
    if (activeIndex < 0) return
    const neighbors = [pillTabs[activeIndex - 1]?.id, pillTabs[activeIndex + 1]?.id].filter(
      (id): id is string => Boolean(id),
    )
    if (neighbors.length === 0) return
    const frame = requestAnimationFrame(() => {
      setVisitedTabIds((prev) => {
        const missing = neighbors.filter((id) => !prev.includes(id))
        return missing.length > 0 ? [...prev, ...missing] : prev
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [deferredActiveTabId, pillTabs])

  const fieldLabels = useMemo(
    () => collectFieldLabels(schemaTabs, fallbackTabs),
    [schemaTabs, fallbackTabs],
  )

  const loadedSources = useMemo(
    () =>
      [refloat && 'refloat', motor && 'motor'].filter((source): source is 'refloat' | 'motor' =>
        Boolean(source),
      ),
    [refloat, motor],
  )

  const searching = query.trim().length > 0

  const schemaSearchResults = useMemo(
    () =>
      searching && schemaTabs ? searchSchemaBoardConfig(schemaTabs, query, loadedSources) : [],
    [searching, schemaTabs, query, loadedSources],
  )

  const fallbackSearchResults = useMemo(
    () => (searching && fallbackTabs ? searchBoardConfig(fallbackTabs, query, loadedSources) : []),
    [searching, fallbackTabs, query, loadedSources],
  )

  const handleFieldChange = useCallback(
    (fieldId: string, nextValue: number | boolean) => {
      if (!canEdit) return
      const currentValue = refloat?.values[fieldId]
      setApplyError(null)
      setPendingChanges((prev) => {
        if (!hasPendingBoardConfigChange(currentValue, nextValue)) {
          return fieldId in prev ? omitPendingKey(prev, fieldId) : prev
        }
        return { ...prev, [fieldId]: nextValue }
      })
    },
    [canEdit, refloat],
  )

  const handleResetField = useCallback((fieldId: string) => {
    setApplyError(null)
    setPendingChanges((prev) => (fieldId in prev ? omitPendingKey(prev, fieldId) : prev))
  }, [])

  const handleDiscardAll = useCallback(() => {
    setPendingChanges({})
    setApplyError(null)
  }, [])

  const pendingCount = Object.keys(pendingChanges).length

  const reviewEntries = useMemo(
    () =>
      refloat
        ? buildBoardConfigReviewEntries({
            changes: pendingChanges,
            currentValues: refloat.values,
            schema,
            refloatBaseVersion: refloat.refloatBaseVersion,
            temperatureUnit,
          })
        : [],
    [pendingChanges, refloat, schema, temperatureUnit],
  )

  const closeOptions = useCallback(() => setOptionsOpen(false), [])
  const resetApplyError = useCallback(() => setApplyError(null), [])

  const xmlTransfer = useBoardConfigXmlTransfer({
    boardId,
    boardName: board?.name,
    canEdit,
    currentValues: refloat?.values,
    schema,
    schemaHash,
    refloatBaseVersion: refloat?.refloatBaseVersion,
    temperatureUnit,
    onCloseOptions: closeOptions,
    onResetApplyError: resetApplyError,
  })

  const handleConfirmApply = useCallback(async () => {
    setSaving(true)
    setApplyError(null)
    const outcome = await applyReviewedBoardConfigChangeset({
      boardId,
      canEdit,
      importPlan: xmlTransfer.importPlan,
      pendingChanges,
      currentSchemaHash: refloat?.schemaHash,
    })
    setSaving(false)
    if (outcome.kind === 'error') {
      setApplyError(outcome.message)
      return
    }
    if (outcome.kind !== 'applied') return
    useBoardConfigValuesStore.getState().replace(outcome.updated)
    if (outcome.isImport) {
      xmlTransfer.clearImportPlan()
      xmlTransfer.setXmlNotice('Config imported and written to board.')
    } else {
      setPendingChanges({})
      setReviewOpen(false)
    }
  }, [boardId, canEdit, pendingChanges, refloat?.schemaHash, xmlTransfer])

  const renderReadOnlyGroup = (group: BoardConfigGroup, titleIcon?: Icon) => (
    <BoardConfigSection
      key={`${group.source}-${group.title}`}
      variant="card"
      showFreshness={false}
      showDescriptions={searching || resolvedActiveTabId === 'quick'}
      boardId={boardId}
      title={group.title}
      titleIcon={titleIcon}
      rows={group.rows}
      values={group.source === 'refloat' ? refloat : motor}
      error={group.source === 'refloat' ? refloatError : motorError}
      empty={`No saved ${group.source === 'motor' ? 'motor ' : ''}config. Connect this board to read it.`}
    />
  )

  const renderMotorGroupsWithCollapse = (groups: BoardConfigGroup[], tabKey: string) => {
    const { primary, advanced, advancedCount } = splitConfigGroups(groups)
    const expanded = expandedTabs.has(tabKey)
    return (
      <View key={tabKey} style={styles.groups}>
        {primary.map((group) => renderReadOnlyGroup(group))}
        {advancedCount > 0 ? (
          <>
            <Button
              label={expanded ? 'Show fewer options' : `Show ${advancedCount} more options`}
              variant="secondary"
              icon={expanded ? CaretUpIcon : CaretDownIcon}
              testID="board-config-more-options"
              onPress={() =>
                setExpandedTabs((current) => {
                  const next = new Set(current)
                  if (next.has(tabKey)) next.delete(tabKey)
                  else next.add(tabKey)
                  return next
                })
              }
            />
            {expanded ? (
              <View style={styles.groups}>
                {advanced.map((group) => renderReadOnlyGroup(group))}
              </View>
            ) : null}
          </>
        ) : null}
      </View>
    )
  }

  const reviewModal = resolveReviewModalState({
    reviewOpen,
    hasImportPlan: xmlTransfer.importPlan !== null,
    canEdit,
    applyError,
    reviewEntries,
    importReviewEntries: xmlTransfer.importReviewEntries,
  })
  const handleCancelReview = useCallback(() => {
    if (saving) return
    if (xmlTransfer.importPlan !== null) xmlTransfer.clearImportPlan()
    else setReviewOpen(false)
  }, [saving, xmlTransfer])

  const handleOpenRawConfig = useCallback(() => {
    setOptionsOpen(false)
    router.push({ pathname: routes.boardConfigRaw, params: { boardId } })
  }, [boardId])

  const mountedTabIds = useMemo(
    () =>
      visitedTabIds.includes(deferredActiveTabId)
        ? visitedTabIds
        : [...visitedTabIds, deferredActiveTabId],
    [visitedTabIds, deferredActiveTabId],
  )
  const riskyPendingCount = reviewEntries.filter((entry) => entry.risk === 'risky').length
  const emptySearchMessage = resolveEmptySearchMessage(Boolean(refloat || motor), query)

  return (
    <View style={styles.container}>
      <PageScrollView
        contentContainerStyle={[styles.content, pendingCount > 0 && styles.contentWithBar]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.heroWrap}>
          <IconHero
            icon={WrenchIcon}
            iconSize={48}
            description="Your board's Refloat config and motor limits, grouped by topic."
          >
            <BoardConfigReadInfo
              refloatReadTime={refloatReadTime}
              motorReadTime={motorReadTime}
              showOfflineHint={refloat !== null && !canEdit}
            />
          </IconHero>
        </View>

        <SearchInput
          value={query}
          onChangeText={setQuery}
          accessibilityLabel="Search board config"
          testID="board-config-search"
          style={styles.search}
        />

        <BoardConfigStatusBanners
          xmlError={xmlTransfer.xmlError}
          xmlNotice={xmlTransfer.xmlNotice}
        />

        {searching ? (
          <View style={styles.groups}>
            <BoardConfigSearchBody
              hasSchema={schemaTabs !== null}
              schemaSearchResults={schemaSearchResults}
              fallbackSearchResults={fallbackSearchResults}
              emptySearchMessage={emptySearchMessage}
              pendingChanges={pendingChanges}
              refloatBaseVersion={refloat?.refloatBaseVersion}
              canEdit={canEdit}
              onFieldChange={handleFieldChange}
              onResetField={handleResetField}
              onFieldInfoPress={setInfoField}
              renderReadOnlyGroup={renderReadOnlyGroup}
            />
          </View>
        ) : (
          <>
            <BoardConfigTabBar
              tabs={pillTabs}
              activeId={resolvedActiveTabId}
              scrollProgress={scrollProgress}
              onSelect={setActiveTab}
            />
            <BoardConfigActiveTabBody
              schemaTabs={displaySchemaTabs}
              fallbackTabs={fallbackTabs}
              activeTabId={deferredActiveTabId}
              mountedTabIds={mountedTabIds}
              scrollProgress={scrollProgress}
              onSelectTabId={setActiveTab}
              pendingChanges={pendingChanges}
              refloatBaseVersion={refloat?.refloatBaseVersion}
              canEdit={canEdit}
              revisionsLoading={recentRevisionsLoading}
              onFieldChange={handleFieldChange}
              onResetField={handleResetField}
              onFieldInfoPress={setInfoField}
              renderMotorGroupsWithCollapse={renderMotorGroupsWithCollapse}
            />
          </>
        )}
      </PageScrollView>

      {pendingCount > 0 ? (
        <BoardConfigPendingBar
          pendingCount={pendingCount}
          riskyPendingCount={riskyPendingCount}
          saving={saving}
          reviewDisabled={!canEdit}
          bottomInset={insets.bottom}
          onDiscard={handleDiscardAll}
          onReview={() => {
            setApplyError(null)
            setReviewOpen(true)
          }}
        />
      ) : null}

      <BoardConfigReviewModal
        visible={reviewModal.visible}
        source={reviewModal.source}
        boardName={board?.name}
        entries={reviewModal.entries}
        skippedFields={xmlTransfer.importPlan?.skippedFields}
        saving={saving}
        confirmDisabled={reviewModal.confirmDisabled}
        error={reviewModal.error}
        onConfirm={handleConfirmApply}
        onCancel={handleCancelReview}
      />

      <BoardConfigFieldInfoModal
        field={infoField}
        refloatBaseVersion={refloat?.refloatBaseVersion}
        onDismiss={() => setInfoField(null)}
      />

      <EdgeDrawer
        visible={optionsOpen}
        triggerRef={optionsAnchorRef}
        title="Board config"
        icon={GearSixIcon}
        onClose={closeOptions}
      >
        <BoardConfigOptionsSheet
          boardId={boardId}
          fieldLabels={fieldLabels}
          canTransferXml={xmlTransfer.canTransferXml}
          onOpenRawConfig={handleOpenRawConfig}
          onExportXml={() => void xmlTransfer.handleExportXml()}
          onImportXml={() => void xmlTransfer.handleImportXml()}
        />
      </EdgeDrawer>
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.neutral.bg },
  content: { flexGrow: 1, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24, gap: 12 },
  contentWithBar: { paddingBottom: 112 },
  heroWrap: { marginBottom: -18 },
  groups: { gap: 18 },
  search: {
    alignSelf: 'center',
    width: '70%',
  },
})
