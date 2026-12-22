import { useState } from 'react'
import {
  ArrowsClockwiseIcon,
  ArrowUpIcon,
  CheckIcon,
  CloudWarningIcon,
  DeviceMobileIcon,
  HardDrivesIcon,
  TrashIcon,
  WatchIcon,
  type Icon,
} from 'phosphor-react-native'

import { ActionCard } from '@/components/base/ActionCard'
import {
  TransferRoute,
  type TransferLink,
  type TransferTone,
} from '@/components/base/TransferRoute'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow, ToggleRow } from '@/components/dev/ShowcaseControls'
import { theme } from '@/constants/theme'

const TONES = {
  success: theme.status.success,
  cyan: theme.palette.cyan,
  sky: theme.palette.sky,
  warning: theme.status.warning,
  error: theme.status.error,
  muted: { color: theme.neutral.textMuted, text: theme.neutral.textSecondary },
} satisfies Record<string, TransferTone>

type ToneName = keyof typeof TONES

const TONE_NAMES = Object.keys(TONES) as ToneName[]

const MIDDLE_ICONS: Record<string, Icon> = {
  check: CheckIcon,
  arrows: ArrowsClockwiseIcon,
  up: ArrowUpIcon,
  warning: CloudWarningIcon,
  trash: TrashIcon,
}

const LINK_STATUS: Record<TransferLink, string> = {
  connected: 'Synced',
  broken: 'Offline',
  forward: 'Sending',
  backward: 'Getting changes',
  checking: 'Checking',
  erasing: 'Deleting',
}

const LINKS: TransferLink[] = ['connected', 'broken', 'forward', 'backward', 'checking', 'erasing']

export function TransferRouteShowcase() {
  const [link, setLink] = useState<TransferLink>('connected')
  const [tone, setTone] = useState<ToneName>('success')
  const [middle, setMiddle] = useState('check')
  const [safeFrom, setSafeFrom] = useState(false)
  const [fromLit, setFromLit] = useState(true)
  const [toLit, setToLit] = useState(true)
  const [detail, setDetail] = useState(true)
  const [watch, setWatch] = useState(false)

  return (
    <ShowcaseCard
      name="TransferRoute"
      controls={
        <>
          <ChipRow
            label="link"
            options={LINKS}
            selected={link}
            onSelect={(value) => setLink(value as TransferLink)}
          />
          <ChipRow
            label="tone"
            options={TONE_NAMES}
            selected={tone}
            onSelect={(value) => setTone(value as ToneName)}
          />
          <ChipRow
            label="icon"
            options={Object.keys(MIDDLE_ICONS)}
            selected={middle}
            onSelect={setMiddle}
          />
          <ToggleRow label="from lit" value={fromLit} onToggle={setFromLit} />
          <ToggleRow label="from success" value={safeFrom} onToggle={setSafeFrom} />
          <ToggleRow label="to lit" value={toLit} onToggle={setToLit} />
          <ToggleRow label="detail" value={detail} onToggle={setDetail} />
          <ToggleRow label="phone → watch" value={watch} onToggle={setWatch} />
        </>
      }
    >
      <TransferRoute
        from={DeviceMobileIcon}
        to={watch ? WatchIcon : HardDrivesIcon}
        icon={MIDDLE_ICONS[middle] ?? CheckIcon}
        tone={TONES[tone]}
        fromTone={safeFrom ? TONES.success : undefined}
        link={link}
        status={LINK_STATUS[link]}
        detail={detail ? '1,253 of 3,480' : undefined}
        fromLit={fromLit}
        toLit={toLit}
      />
    </ShowcaseCard>
  )
}

export function ActionCardShowcase() {
  const [tone, setTone] = useState<ToneName>('error')
  const [action, setAction] = useState(true)
  const [loading, setLoading] = useState(false)
  const [dismiss, setDismiss] = useState(false)
  const [note, setNote] = useState(false)
  const [error, setError] = useState(false)

  return (
    <ShowcaseCard
      name="ActionCard"
      controls={
        <>
          <ChipRow
            label="accent"
            options={TONE_NAMES}
            selected={tone}
            onSelect={(value) => setTone(value as ToneName)}
          />
          <ToggleRow label="action" value={action} onToggle={setAction} />
          <ToggleRow label="loading" value={loading} onToggle={setLoading} />
          <ToggleRow label="dismiss" value={dismiss} onToggle={setDismiss} />
          <ToggleRow label="note" value={note} onToggle={setNote} />
          <ToggleRow label="error" value={error} onToggle={setError} />
        </>
      }
    >
      <ActionCard
        icon={CloudWarningIcon}
        accent={TONES[tone].color}
        title="Your changes are safe on this phone"
        message="We’ll keep trying to send them."
        action={action ? { label: 'Try again', onPress: () => undefined, loading } : undefined}
        note={note ? 'Nothing leaves your phone until you try again.' : undefined}
        error={error ? 'Could not start sync.' : null}
        onDismiss={dismiss ? () => undefined : undefined}
      />
    </ShowcaseCard>
  )
}
