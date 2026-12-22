import { useIsFocused, useNavigation, useRouter } from 'expo-router'
import { CaretDownIcon, CaretUpIcon, WarningCircleIcon } from 'phosphor-react-native'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { Button } from '@/components/base/Button'
import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import { TuneGroupGrid } from '@/modules/tune/components/TuneGroupGrid'
import { TunePreviewSection } from '@/modules/tune/components/TunePreviewSection'
import { TuneSyncBar } from '@/modules/tune/components/TuneSyncBar'
import { useTuneModals } from '@/modules/tune/hooks/useTuneModals'
import { useTuneScreenData } from '@/modules/tune/hooks/useTuneScreenData'
import { tuneRouteView } from '@/modules/tune/lib/tuneRouteView'
import { reportTuneCompatibilityIssue } from '@/modules/tune/lib/tuneCompatibilityReporting'
import { BasicSliderItemCell, TuneFieldCell } from '@/modules/tune/screens/TuneFieldCells'
import { TuneModalHost } from '@/modules/tune/screens/TuneModalHost'
import { TuneHeaderActions } from '@/modules/tune/screens/TuneHeaderActions'
import { TuneProfileHero } from '@/modules/tune/screens/TuneProfileHero'
import { TuneScreenStates } from '@/modules/tune/screens/TuneScreenStates'
import { useTuneProfileStore } from '@/modules/tune/store/tuneProfileStore'
import { routes } from '@/navigation/routes'

export function TuneScreen() {
  const navigation = useNavigation()
  const router = useRouter()
  const isFocused = useIsFocused()
  const {
    activeProfile,
    allBoards,
    basicSliders,
    bleStatus,
    boardConnected,
    boardDiffByField,
    boardConfig,
    boardSnapshotStatus,
    boardsLoaded,
    dirtyFields,
    displayGroups,
    draftFields,
    firmwareCommandsTrusted,
    firmwareCommandBlockReason,
    loadOffline,
    loadOnline,
    profileError,
    profileFields,
    profileState,
    profiles,
    resolvedFieldsById,
    retryBoardSnapshot,
    schemaMismatchFields,
    selectedBoard,
    selectedBoardId,
    syncBarState,
    tuneCompatibilityIssue,
  } = useTuneScreenData()
  const reportedCompatibilityIssue = useRef<string | null>(null)
  const [advancedSettingsVisible, setAdvancedSettingsVisible] = useState(false)
  const setActiveProfile = useTuneProfileStore((s) => s.setActiveProfile)
  const revertField = useTuneProfileStore((s) => s.revertField)
  const acceptBoardField = useTuneProfileStore((s) => s.acceptBoardField)
  const acceptAllBoardValues = useTuneProfileStore((s) => s.acceptAllBoardValues)
  const discardAllEdits = useTuneProfileStore((s) => s.discardAllEdits)
  const saveActiveProfile = useTuneProfileStore((s) => s.saveActiveProfile)
  const saveAndSyncActiveProfile = useTuneProfileStore((s) => s.saveAndSyncActiveProfile)
  const retryPendingBoardSync = useTuneProfileStore((s) => s.retryPendingBoardSync)
  const discardPendingBoardSync = useTuneProfileStore((s) => s.discardPendingBoardSync)
  const syncToBoard = useTuneProfileStore((s) => s.syncToBoard)

  const modals = useTuneModals(
    activeProfile,
    basicSliders,
    draftFields,
    allBoards,
    selectedBoardId,
    resolvedFieldsById,
  )

  useEffect(() => {
    if (!tuneCompatibilityIssue || !boardConfig) return
    const refloatVersion = selectedBoard?.link?.refloatVersion ?? null
    const reportKey = [selectedBoardId, refloatVersion].join(':')
    if (reportedCompatibilityIssue.current === reportKey) return
    reportedCompatibilityIssue.current = reportKey
    reportTuneCompatibilityIssue(tuneCompatibilityIssue, boardConfig, {
      refloatVersion,
    })
  }, [boardConfig, selectedBoard?.link?.refloatVersion, selectedBoardId, tuneCompatibilityIssue])

  const openHistory = useCallback(() => {
    router.push(
      selectedBoardId
        ? { pathname: routes.boardConfigHistory, params: { boardId: selectedBoardId } }
        : routes.boardConfigHistory,
    )
  }, [router, selectedBoardId])

  const hasTuneView = activeProfile != null
  const readingBoard = boardSnapshotStatus === 'loading'

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <TuneHeaderActions
          showHistory={hasTuneView}
          showReadBoard={boardConnected}
          readingBoard={readingBoard}
          readBoardDisabled={!firmwareCommandsTrusted}
          onOpenHistory={openHistory}
          onReadBoard={() => void loadOnline()}
        />
      ),
    })
  }, [
    boardConnected,
    firmwareCommandsTrusted,
    hasTuneView,
    loadOnline,
    navigation,
    openHistory,
    readingBoard,
  ])

  const handleSave = () => {
    // intentional-suppression: Tune store error is rendered by the active screen or modal
    void saveActiveProfile().catch(() => undefined)
  }

  const handleSaveAndSync = () => {
    if (!firmwareCommandsTrusted) return
    // intentional-suppression: Tune store error is rendered by the active screen or modal
    void saveAndSyncActiveProfile().catch(() => undefined)
  }

  const handleRetryPendingSync = () => {
    if (!firmwareCommandsTrusted) return
    // intentional-suppression: Tune store error is rendered by the active screen or modal
    void retryPendingBoardSync().catch(() => undefined)
  }

  const handleSync = () => {
    if (!firmwareCommandsTrusted) return
    // intentional-suppression: Tune store error is rendered by the active screen or modal
    void syncToBoard().catch(() => undefined)
  }

  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <TuneScreenStates
        hasTuneView={hasTuneView}
        boardsLoaded={boardsLoaded}
        selectedBoardId={selectedBoardId}
        profileState={profileState}
        firmwareCommandBlockReason={firmwareCommandBlockReason}
        loadOnline={loadOnline}
        loadOffline={loadOffline}
      />

      <TunePreviewSection
        fields={profileFields ?? {}}
        active={isFocused}
        visible={hasTuneView}
        header={
          activeProfile && syncBarState ? (
            <TuneProfileHero
              route={tuneRouteView({
                sync: syncBarState,
                phase: bleStatus,
                commandsBlocked: boardConnected && !firmwareCommandsTrusted,
              })}
              profiles={profiles}
              activeProfile={activeProfile}
              modals={modals}
              onSelectProfile={setActiveProfile}
            />
          ) : null
        }
        railId={allBoards.find((board) => board.id === selectedBoardId)?.personalization?.railId}
        railColorId={
          allBoards.find((board) => board.id === selectedBoardId)?.personalization?.railColorId
        }
      >
        {profileError ? (
          <View style={styles.errorBanner}>
            <WarningCircleIcon size={16} color={theme.status.error.color} />
            <Text style={styles.errorBannerText}>{profileError}</Text>
          </View>
        ) : null}

        {schemaMismatchFields ? (
          <Pressable
            style={styles.schemaMismatchBar}
            onPress={() =>
              modals.showBadgeInfo(
                'Schema Mismatch',
                `Profile and board have different field sets.${
                  schemaMismatchFields.profileOnly.length > 0
                    ? `\n\nIn profile but not board: ${schemaMismatchFields.profileOnly.join(', ')}`
                    : ''
                }${
                  schemaMismatchFields.boardOnly.length > 0
                    ? `\n\nIn board but not profile: ${schemaMismatchFields.boardOnly.join(', ')}`
                    : ''
                }`,
              )
            }
          >
            <WarningCircleIcon size={16} color={theme.palette.yellow.color} weight="fill" />
            <View style={styles.schemaMismatchTextWrap}>
              <Text style={styles.schemaMismatchTitle}>Schema mismatch</Text>
              <Text style={styles.schemaMismatchText}>
                {schemaMismatchFields.profileOnly.length > 0
                  ? `${schemaMismatchFields.profileOnly.length} field${schemaMismatchFields.profileOnly.length === 1 ? '' : 's'} in profile not on board`
                  : ''}
                {schemaMismatchFields.profileOnly.length > 0 &&
                schemaMismatchFields.boardOnly.length > 0
                  ? ' · '
                  : ''}
                {schemaMismatchFields.boardOnly.length > 0
                  ? `${schemaMismatchFields.boardOnly.length} new field${schemaMismatchFields.boardOnly.length === 1 ? '' : 's'} on board`
                  : ''}
              </Text>
            </View>
          </Pressable>
        ) : null}

        <TuneGroupGrid title="Basic">
          {basicSliders.map((item) => (
            <BasicSliderItemCell
              key={item.id}
              item={item}
              editable
              fullWidth={item.id === 'aggressiveness' || item.id === 'atrIntensity'}
              onPress={modals.openBasicSliderEditor}
              onResetFormula={() => modals.handleBasicSliderReset(item.id)}
            />
          ))}
        </TuneGroupGrid>

        <View style={styles.advancedSettingsToggle}>
          <Button
            label={advancedSettingsVisible ? 'Hide advanced settings' : 'Show advanced settings'}
            icon={advancedSettingsVisible ? CaretUpIcon : CaretDownIcon}
            iconPosition="right"
            variant="secondary"
            size="sm"
            onPress={() => setAdvancedSettingsVisible((visible) => !visible)}
          />
        </View>

        {advancedSettingsVisible
          ? displayGroups.map((group) => (
              <TuneGroupGrid
                key={group.id}
                title={group.title}
                subtitle={`${group.fields.length} profile values${
                  group.fields.some((field) => boardDiffByField.has(field.id))
                    ? ` - ${
                        group.fields.filter((field) => boardDiffByField.has(field.id)).length
                      } changed`
                    : ''
                }`}
              >
                {group.fields.map((field) => (
                  <TuneFieldCell
                    key={field.id}
                    field={field}
                    savedValue={activeProfile?.fields[field.id]}
                    boardValue={boardDiffByField.get(field.id)?.boardValue}
                    profileValue={boardDiffByField.get(field.id)?.profileValue}
                    dirty={Object.prototype.hasOwnProperty.call(dirtyFields, field.id)}
                    boardChanged={boardDiffByField.has(field.id)}
                    onPress={modals.openFieldEditor}
                    onRevert={() => revertField(field.id)}
                    onAcceptBoard={() => acceptBoardField(field.id)}
                  />
                ))}
              </TuneGroupGrid>
            ))
          : null}
      </TunePreviewSection>

      {hasTuneView && !modals.editor ? (
        <TuneSyncBar
          state={syncBarState}
          onSave={handleSave}
          onSaveAndSync={handleSaveAndSync}
          onRetryPendingSync={handleRetryPendingSync}
          onDiscardPendingSync={discardPendingBoardSync}
          onSync={handleSync}
          onUpdateTune={acceptAllBoardValues}
          onDiscard={discardAllEdits}
          onRetryConfig={() => void retryBoardSnapshot()}
        />
      ) : null}
      <TuneModalHost modals={modals} />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.neutral.bg,
  },
  errorBanner: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    backgroundColor: theme.status.error.bg,
    borderColor: theme.status.error.border,
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
  },
  errorBannerText: {
    color: theme.status.error.text,
    flex: 1,
  },
  schemaMismatchBar: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.palette.yellow.border,
    backgroundColor: theme.palette.yellow.bg,
    padding: 12,
  },
  schemaMismatchTextWrap: {
    flex: 1,
    gap: 2,
  },
  schemaMismatchTitle: {
    color: theme.palette.yellow.text,
    fontSize: 13,
    fontWeight: '900',
  },
  schemaMismatchText: {
    color: theme.palette.yellow.color,
    fontSize: 11,
    fontWeight: '700',
  },
  advancedSettingsToggle: {
    alignItems: 'center',
  },
})
