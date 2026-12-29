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
import { View } from 'react-native'

import { Button } from '@/components/base/Button'
import { Text } from '@/components/base/Text'
import { theme, type ThemeColor } from '@/constants/theme'
import { formatBytes } from '@/helpers/format'
import { createThemedStyles } from '@/hooks/createThemedStyles'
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
  const styles = useStyles()
  return (
    <View style={styles.hero}>
      <View style={styles.heroIcon}>
        <HeroIcon size={34} color={color} weight="duotone" />
      </View>
      <Text style={styles.title}>{title}</Text>
      <Text variant="body" tone="secondary" style={styles.body}>
        {body}
      </Text>
    </View>
  )
}

function ProgressDetails({ progress }: { progress: SendProgress | null }) {
  const styles = useStyles()
  const total = progress?.totalBytes ?? 0
  const sent = progress?.sentBytes ?? 0
  const fraction = total > 0 ? Math.min(1, sent / total) : 0
  const items = progress?.items ?? []
  const done = items.filter((item) => item.state === 'sent').length
  return (
    <View style={styles.progress}>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${Math.round(fraction * 100)}%` }]} />
      </View>
      <View style={styles.progressRow}>
        <Text variant="hint" tone="muted" weight="600">
          {items.length > 0 ? `${done} of ${items.length} sent` : 'Preparing report'}
        </Text>
        <Text variant="hint" tone="muted" weight="600">
          {total > 0
            ? `${Math.round(fraction * 100)}% · ${formatBytes(sent)} / ${formatBytes(total)}`
            : ''}
        </Text>
      </View>
      {items.map((item) => (
        <View key={item.key} style={styles.itemRow}>
          <Text variant="detail" tone="secondary" style={styles.itemLabel} numberOfLines={1}>
            {item.label}
          </Text>
          <Text variant="detail" tone="muted" weight="600">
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
  const styles = useStyles()
  const [copied, setCopied] = useState(false)
  return (
    <View style={styles.codeCard}>
      <Text variant="hint" tone="muted" weight="700" style={styles.codeLabel}>
        Reference code
      </Text>
      <Text variant="hero" weight="800" style={styles.code} selectable testID="report-code">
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
  const styles = useStyles()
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

const useStyles = createThemedStyles((t) => ({
  container: {
    gap: theme.space.lg,
    paddingTop: theme.space.xl,
  },
  hero: {
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: theme.space.md,
  },
  heroIcon: {
    width: 72,
    height: 72,
    borderRadius: theme.radius.pill,
    backgroundColor: t.neutral.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: theme.space.xs,
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    textAlign: 'center',
  },
  body: {
    lineHeight: 20,
    textAlign: 'center',
  },
  progress: {
    gap: theme.space.sm,
  },
  track: {
    height: 8,
    borderRadius: theme.radius.pill,
    backgroundColor: t.neutral.surface,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: theme.radius.pill,
    backgroundColor: t.palette.cyan.color,
  },
  progressRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: theme.space.md,
  },
  itemLabel: {
    flex: 1,
  },
  codeCard: {
    alignItems: 'center',
    gap: theme.space.sm,
    borderRadius: theme.radius.md,
    padding: theme.space.lg,
    backgroundColor: t.neutral.surface,
  },
  codeLabel: {
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  code: {
    letterSpacing: 1,
  },
}))
