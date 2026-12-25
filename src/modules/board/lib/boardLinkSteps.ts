import type {
  BoardCandidate,
  BoardLink,
  BoardProbeProgressEvent,
  BoardProbeStep,
} from 'vescape-core'

import type { StepProgress, StepState } from '@/components/base/StepTimeline'
import { formatBoardTransport, formatRefloatIdentity } from '@/modules/board/lib/boardTransport'

export type BoardLinkStepKey = 'bluetooth' | 'controller' | 'firmware' | 'settings'

export interface BoardLinkStep {
  key: BoardLinkStepKey
  label: string
  state: StepState
  caption?: string
  progress?: StepProgress
}

export interface BoardLinkState {
  phase: 'linking' | 'picking' | 'failed'
  progress: BoardProbeProgressEvent | null
  candidate: BoardCandidate | null
  linked: boolean
}

const PROBE_STEPS: BoardProbeStep[] = [
  'connecting',
  'handshake',
  'pinging',
  'probing',
  'bms',
  'identity',
  'session',
  'config',
  'motor-config',
]
const ACTIVE_CAPTIONS = [
  'Opening the connection',
  'Checking for a VESC',
  'Looking for controllers',
  'Waiting for telemetry',
  'Looking for a smart BMS',
  'Reading firmware',
  'Opening a session',
  'Reading Refloat config',
  'Reading motor config',
]
const FAILED_CAPTIONS = [
  'Could not connect',
  'No VESC service on this device',
  'No controller answered',
  'No controller answered',
  'No controller answered',
  'No controller answered',
  'Could not open a session',
  'Could not read Refloat config',
  'Could not read motor config',
]
const SESSION_REACH = PROBE_STEPS.indexOf('session')
const FIRMWARE_REACH = PROBE_STEPS.indexOf('bms')
const CONTROLLER_REACH = PROBE_STEPS.indexOf('pinging')

const GROUPS: {
  key: BoardLinkStepKey
  label: string
  first: number
  parts: number
  waiting?: string
}[] = [
  { key: 'bluetooth', label: 'Bluetooth', first: 0, parts: 2 },
  {
    key: 'controller',
    label: 'Controller',
    first: CONTROLLER_REACH,
    parts: 2,
    waiting: 'Finds the motor controller',
  },
  {
    key: 'firmware',
    label: 'Battery and firmware',
    first: FIRMWARE_REACH,
    parts: 2,
    waiting: 'Checks what is on board',
  },
  {
    key: 'settings',
    label: 'Board settings',
    first: SESSION_REACH,
    parts: 3,
    waiting: 'Saves a copy on this phone',
  },
]

export function linkCandidate(link: BoardLink): BoardCandidate | null {
  if (link.transport == null) return null
  return {
    transport: link.transport,
    hasBms: link.hasBms === true,
    vescFirmwareVersion: link.vescFirmwareVersion,
    refloatVersion: link.refloatVersion,
    refloatBaseVersion: link.refloatBaseVersion,
    controllerId: link.controllerId,
  }
}

export function probeReach(step: BoardProbeStep | undefined): number {
  if (!step) return 0
  if (step === 'completed') return PROBE_STEPS.length
  return Math.max(0, PROBE_STEPS.indexOf(step))
}

function currentReach({ phase, progress, linked }: BoardLinkState): number {
  if (linked) return PROBE_STEPS.length
  const reach = probeReach(progress?.step)
  if (phase === 'picking') return Math.max(SESSION_REACH, reach)
  if (phase === 'failed' && reach >= FIRMWARE_REACH && reach < SESSION_REACH) {
    return FIRMWARE_REACH - 1
  }
  return reach
}

function doneCaption(key: BoardLinkStepKey, { candidate, progress }: BoardLinkState): string {
  switch (key) {
    case 'bluetooth':
      return 'Connected'
    case 'controller': {
      const transport = candidate?.transport ?? progress?.transport ?? null
      return transport === null ? 'Found' : formatBoardTransport(transport)
    }
    case 'firmware': {
      const bms = candidate?.hasBms ? 'Smart BMS' : null
      const refloat = candidate ? formatRefloatIdentity(candidate) : null
      return [bms, refloat ?? 'Refloat version missing'].filter(Boolean).join(', ')
    }
    case 'settings':
      return 'Saved on this phone'
  }
}

export function boardLinkSteps(link: BoardLinkState): BoardLinkStep[] {
  const reach = currentReach(link)
  return GROUPS.map(({ key, label, first, parts, waiting }) => {
    if (reach >= first + parts) {
      return { key, label, state: 'done', caption: doneCaption(key, link) }
    }
    if (reach < first) return { key, label, state: 'pending', caption: waiting }
    if (link.phase === 'failed') {
      return { key, label, state: 'failed', caption: FAILED_CAPTIONS[reach] }
    }
    return {
      key,
      label,
      state: 'active',
      caption: ACTIVE_CAPTIONS[reach],
      progress: { done: reach - first, parts },
    }
  })
}

export function boardLinkStatus(link: BoardLinkState): string {
  if (link.linked) return 'Linked'
  if (link.phase !== 'failed') return 'Connecting'
  const reach = currentReach(link)
  if (reach === 0) return 'No connection'
  if (reach < CONTROLLER_REACH) return 'Not a VESC board'
  return reach < SESSION_REACH ? 'No controller' : 'Not finished'
}
