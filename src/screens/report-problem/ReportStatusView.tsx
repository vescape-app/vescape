import * as Clipboard from 'expo-clipboard'
import {
  ArrowClockwiseIcon,
  CheckIcon,
  CloudArrowUpIcon,
  CloudXIcon,
  CopyIcon,
  type Icon,
} from 'phosphor-react-native'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/base/Button'
import { Text } from '@/components/base/Text'
import { theme, type ThemeColor } from '@/constants/theme'
import { formatBytes } from '@/helpers/format'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import type { SendFailure, SendProgress } from '@/screens/report-problem/sendProblemReport'
import type { ReportPhase } from '@/screens/report-problem/useProblemReport'

const FAILURE_COPY: Record<SendFailure, string> = {
  preparation: 'Vescape could not prepare the report data on this phone.',
  network: 'The connection dropped.',
  upload: 'A file stopped uploading.',
  'rate-limited': 'Too many reports in a short time. Wait a few minutes.',
  'too-large': 'The report is too large. Turn off some data or remove a file.',
  rejected: 'The server did not accept this report.',
  server: 'The server had a problem.',
  cancelled: 'The upload was cancelled.',
}

const CONNECTION_FAILURES = new Set<SendFailure>(['network', 'upload'])

function Hero({
  icon: HeroIcon,
  color,
  title,
  body,
}: {
  icon: Icon
  color: ThemeColor
  title: string
  body: string
}) {
  const neutral = useResolvedNeutralColors()
  return (
    <View style={styles.hero}>
      <View style={[styles.heroIcon, { backgroundColor: neutral.surface }]}>
        <HeroIcon size={34} color={color} weight="duotone" />
      </View>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.body}>{body}</Text>
    </View>
  )
}

function ProgressDetails({ progress }: { progress: SendProgress | null }) {
  const neutral = useResolvedNeutralColors()
  const total = progress?.totalBytes ?? 0
  const sent = progress?.sentBytes ?? 0
  const fraction = total > 0 ? Math.min(1, sent / total) : 0
  const items = progress?.items ?? []
  const done = items.filter((item) => item.state === 'sent').length
  return (
    <View style={styles.progress}>
      <View style={[styles.track, { backgroundColor: neutral.surface }]}>
        <View
          style={[
            styles.fill,
            { width: `${Math.round(fraction * 100)}%`, backgroundColor: theme.palette.cyan.color },
          ]}
        />
      </View>
      <View style={styles.progressRow}>
        <Text style={styles.progressText}>
          {items.length > 0 ? `${done} of ${items.length} sent` : 'Preparing report'}
        </Text>
        <Text style={styles.progressText}>
          {total > 0
            ? `${Math.round(fraction * 100)}% · ${formatBytes(sent)} / ${formatBytes(total)}`
            : ''}
        </Text>
      </View>
      {items.map((item) => (
        <View key={item.key} style={styles.itemRow}>
          <Text style={styles.itemLabel} numberOfLines={1}>
            {item.label}
          </Text>
          <Text style={styles.itemState}>
            {item.state === 'sent'
              ? 'Sent'
              : item.state === 'sending'
                ? `${Math.round((item.sentBytes / Math.max(1, item.bytes)) * 100)}%`
                : item.state === 'failed'
                  ? 'Stopped'
                  : formatBytes(item.bytes)}
          </Text>
        </View>
      ))}
    </View>
  )
}

function CopyCode({ code }: { code: string }) {
  const neutral = useResolvedNeutralColors()
  const [copied, setCopied] = useState(false)
  return (
    <View style={[styles.codeCard, { backgroundColor: neutral.surface }]}>
      <Text style={styles.codeLabel}>Reference code</Text>
      <Text style={styles.code} selectable testID="report-code">
        {code}
      </Text>
      <Button
        label={copied ? 'Copied' : 'Copy'}
        icon={copied ? CheckIcon : CopyIcon}
        variant="secondary"
        size="sm"
        onPress={async () => {
          await Clipboard.setStringAsync(code)
          setCopied(true)
        }}
      />
    </View>
  )
}

export function ReportStatusView({
  phase,
  onCancel,
  onRetry,
  onBackToForm,
  onDone,
}: {
  phase: Exclude<ReportPhase, { kind: 'form' }>
  onCancel: () => void
  onRetry: () => void
  onBackToForm: () => void
  onDone: () => void
}) {
  if (phase.kind === 'uploading') {
    return (
      <View style={styles.container}>
        <Hero
          icon={CloudArrowUpIcon}
          color={theme.palette.cyan.color}
          title="Sending report"
          body="Keep Vescape open while uploading. Leaving the app stops the upload."
        />
        <ProgressDetails progress={phase.progress} />
        <Button label="Cancel" variant="secondary" size="lg" onPress={onCancel} />
      </View>
    )
  }
  if (phase.kind === 'error') {
    return (
      <View style={styles.container}>
        <Hero
          icon={CloudXIcon}
          color={theme.palette.red.color}
          title="Upload stopped"
          body={`${FAILURE_COPY[phase.failure]} Your report is still here, nothing was lost.${CONNECTION_FAILURES.has(phase.failure) ? ' Try again when you have signal or Wi-Fi.' : ''}`}
        />
        {phase.progress ? <ProgressDetails progress={phase.progress} /> : null}
        <Button
          label="Try again"
          icon={ArrowClockwiseIcon}
          accent={theme.palette.cyan.color}
          size="lg"
          onPress={onRetry}
          testID="report-retry"
        />
        <Button label="Back to report" variant="secondary" size="lg" onPress={onBackToForm} />
      </View>
    )
  }
  return (
    <View style={styles.container}>
      <Hero
        icon={CheckIcon}
        color={theme.palette.green.color}
        title="Report sent"
        body="Thanks. The team will look at it. If you want to follow up, mention this code on Discord or by email."
      />
      <CopyCode code={phase.code} />
      <Button label="Done" variant="secondary" size="lg" onPress={onDone} />
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    gap: 16,
    paddingTop: 24,
  },
  hero: {
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
  },
  heroIcon: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  title: {
    color: theme.neutral.textPrimary,
    fontSize: 22,
    fontWeight: '800',
    textAlign: 'center',
  },
  body: {
    color: theme.neutral.textSecondary,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  progress: {
    gap: 8,
  },
  track: {
    height: 8,
    borderRadius: 4,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: 4,
  },
  progressRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  progressText: {
    color: theme.neutral.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
  },
  itemLabel: {
    flex: 1,
    color: theme.neutral.textSecondary,
    fontSize: 13,
  },
  itemState: {
    color: theme.neutral.textMuted,
    fontSize: 13,
    fontWeight: '600',
  },
  codeCard: {
    alignItems: 'center',
    gap: 8,
    borderRadius: 12,
    padding: 16,
  },
  codeLabel: {
    color: theme.neutral.textMuted,
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  code: {
    color: theme.neutral.textPrimary,
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: 1,
  },
})
