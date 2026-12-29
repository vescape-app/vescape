import { StyleSheet, View } from 'react-native'
import {
  ArrowCounterClockwiseIcon,
  DownloadSimpleIcon,
  InfoIcon,
  SlidersHorizontalIcon,
  WarningIcon,
} from 'phosphor-react-native'

import { Banner } from '@/components/base/Banner'
import { Button } from '@/components/base/Button'
import { Text } from '@/components/base/Text'
import { FadeCardModal } from '@/components/modals/FadeCardModal'
import { theme } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { ConfigBadge } from '@/modules/board/components/ConfigBadge'
import type {
  BoardConfigReviewEntry,
  BoardConfigReviewSource,
  BoardConfigSkippedField,
} from '@/modules/board/lib/boardConfigChangeset'

export interface BoardConfigReviewModalProps {
  visible: boolean
  source: BoardConfigReviewSource
  boardName?: string | null
  contextLabel?: string | null
  contextWarning?: string | null
  entries: BoardConfigReviewEntry[]
  skippedFields?: BoardConfigSkippedField[]
  saving?: boolean
  confirmDisabled?: boolean
  error?: string | null
  onConfirm: () => void | Promise<void>
  onCancel: () => void
}

const SOURCE_META: Record<
  BoardConfigReviewSource,
  { title: string; confirmLabel: string; retryLabel: string; icon: typeof SlidersHorizontalIcon }
> = {
  app: {
    title: 'Review config changes',
    confirmLabel: 'Apply changes',
    retryLabel: 'Retry apply',
    icon: SlidersHorizontalIcon,
  },
  revert: {
    title: 'Review config revert',
    confirmLabel: 'Revert config',
    retryLabel: 'Retry revert',
    icon: ArrowCounterClockwiseIcon,
  },
  import: {
    title: 'Review config import',
    confirmLabel: 'Import config',
    retryLabel: 'Retry import',
    icon: DownloadSimpleIcon,
  },
}

export function BoardConfigReviewModal({
  visible,
  source,
  boardName,
  contextLabel,
  contextWarning,
  entries,
  skippedFields = EMPTY_SKIPPED,
  saving = false,
  confirmDisabled = false,
  error,
  onConfirm,
  onCancel,
}: BoardConfigReviewModalProps) {
  const styles = useStyles()
  const meta = SOURCE_META[source]
  const riskyCount = entries.filter((entry) => entry.risk === 'risky').length
  const rebootEntries = entries.filter((entry) => entry.rebootNote != null)
  const missingInSavedCount = skippedFields.filter(
    (item) => item.reason === 'Not in saved revision',
  ).length
  const detailedSkippedFields = skippedFields.filter(
    (item) => item.reason !== 'Not in saved revision',
  )

  return (
    <FadeCardModal
      visible={visible}
      title={meta.title}
      titleIcon={meta.icon}
      titleIconColor={theme.palette.sky.color}
      onRequestClose={onCancel}
      dismissDisabled={saving}
      bodyMaxHeight={420}
      cardStyle={styles.card}
      footer={
        <View style={styles.footer}>
          <Button
            label="Cancel"
            variant="secondary"
            disabled={saving}
            onPress={onCancel}
            style={styles.footerButton}
            testID="board-config-review-cancel"
          />
          <Button
            label={saving ? 'Writing…' : error ? meta.retryLabel : meta.confirmLabel}
            variant={riskyCount > 0 ? 'destructive' : 'primary'}
            disabled={saving || confirmDisabled || entries.length === 0}
            onPress={() => void onConfirm()}
            style={styles.footerButton}
            testID="board-config-review-confirm"
          />
        </View>
      }
    >
      <View style={styles.body}>
        <Text variant="detail" weight="600" tone="secondary">
          {boardName
            ? `${entries.length} ${entries.length === 1 ? 'change' : 'changes'} for ${boardName}`
            : `${entries.length} ${entries.length === 1 ? 'change' : 'changes'} to write`}
        </Text>

        {contextLabel ? (
          <Text variant="hint" tone="muted">
            {contextLabel}
          </Text>
        ) : null}

        {contextWarning ? <Banner variant="warning" message={contextWarning} /> : null}

        {riskyCount > 0 ? (
          <Banner
            variant="warning"
            title="Safety-sensitive settings included"
            message={`${riskyCount} ${riskyCount === 1 ? 'field affects' : 'fields affect'} cutoffs, specs, or board safety. Double-check values before writing.`}
          />
        ) : null}

        {rebootEntries.length > 0 ? (
          <Banner
            variant="info"
            title="Board reboot required"
            message={
              rebootEntries.length === 1
                ? rebootEntries[0]!.rebootNote!
                : 'Some LED settings require a board reboot before they take effect.'
            }
          />
        ) : null}

        {entries.length === 0 && skippedFields.length > 0 ? (
          <Banner
            variant="info"
            message="No writable changes found. Every differing field in this source was skipped."
          />
        ) : null}

        {error ? <Banner variant="error" title="Write failed" message={error} /> : null}

        <View style={styles.list}>
          {entries.map((entry) => {
            return (
              <View
                key={entry.fieldId}
                style={styles.entryRow}
                testID={`board-config-review-row-${entry.fieldId}`}
              >
                <View style={styles.entryHeader}>
                  <Text variant="body" weight="700" style={styles.entryLabel}>
                    {entry.label}
                  </Text>
                  {entry.risk === 'risky' ? (
                    <ConfigBadge label="Risky" icon={WarningIcon} hue={theme.status.warning} />
                  ) : null}
                </View>
                <Text variant="detail" weight="600" tone="secondary" style={styles.diffLine}>
                  <Text tone="error" weight="700">
                    {entry.oldFormatted}
                  </Text>
                  {' → '}
                  <Text tone="green" weight="700">
                    {entry.newFormatted}
                  </Text>
                </Text>
                {entry.rebootNote ? (
                  <View style={styles.rebootLine}>
                    <InfoIcon size={12} color={theme.palette.sky.color} weight="duotone" />
                    <Text variant="caption" weight="600" tone="sky" style={styles.rebootText}>
                      {entry.rebootNote}
                    </Text>
                  </View>
                ) : null}
              </View>
            )
          })}
        </View>

        {skippedFields.length > 0 ? (
          <View style={styles.skippedSection}>
            <Text variant="section">{`Skipped (${skippedFields.length})`}</Text>
            {missingInSavedCount > 0 ? (
              <View style={styles.skippedRow}>
                <Text variant="detail" weight="600" tone="secondary">
                  {`${missingInSavedCount} newer firmware ${missingInSavedCount === 1 ? 'field' : 'fields'}`}
                </Text>
                <Text variant="hint" tone="muted">
                  Not in saved revision (kept as current)
                </Text>
              </View>
            ) : null}
            {detailedSkippedFields.map((skipped) => (
              <View key={skipped.fieldId} style={styles.skippedRow}>
                <Text variant="detail" weight="600" tone="secondary">
                  {skipped.label ?? skipped.fieldId}
                </Text>
                <Text variant="hint" tone="muted">
                  {skipped.reason}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>
    </FadeCardModal>
  )
}

const EMPTY_SKIPPED: BoardConfigSkippedField[] = []

const useStyles = createThemedStyles((t) => ({
  card: {
    maxWidth: 420,
  },
  body: {
    gap: 12,
  },
  list: {
    gap: 2,
  },
  entryRow: {
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.neutral.border,
    gap: 4,
  },
  entryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  entryLabel: {
    flex: 1,
  },
  diffLine: {
    fontVariant: ['tabular-nums'],
  },
  rebootLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 2,
  },
  rebootText: {
    flex: 1,
  },
  skippedSection: {
    marginTop: 4,
    gap: 4,
  },
  skippedRow: {
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.neutral.border,
    gap: 2,
  },
  footer: {
    flexDirection: 'row',
    gap: 10,
  },
  footerButton: {
    flex: 1,
  },
}))
