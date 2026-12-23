import { useState } from 'react'
import type { BoardCandidate, BoardProbeStep } from 'vescape-core'

import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow, ToggleRow } from '@/components/dev/ShowcaseControls'
import { BoardLinkTimeline } from '@/modules/board/components/BoardLinkTimeline'

const STEPS: BoardProbeStep[] = [
  'connecting',
  'handshake',
  'pinging',
  'probing',
  'bms',
  'identity',
  'session',
  'config',
  'motor-config',
  'completed',
]

const CANDIDATES: BoardCandidate[] = [
  { transport: 'direct', hasBms: false },
  { transport: 98, hasBms: true, refloatVersion: 'Refloat 1.2.1' },
]

export function BoardLinkTimelineShowcase() {
  const [step, setStep] = useState<BoardProbeStep>('connecting')
  const [failed, setFailed] = useState(false)
  const [two, setTwo] = useState(false)
  const [selected, setSelected] = useState(CANDIDATES[1]!)
  const probed = STEPS.indexOf(step) >= STEPS.indexOf('session')
  const linked = step === 'completed'

  return (
    <ShowcaseCard
      name="BoardLinkTimeline"
      controls={
        <>
          <ChipRow
            label="step"
            options={STEPS}
            selected={step}
            onSelect={(value) => setStep(value as BoardProbeStep)}
          />
          <ToggleRow label="failed" value={failed} onToggle={setFailed} />
          <ToggleRow label="two controllers" value={two} onToggle={setTwo} />
        </>
      }
    >
      <BoardLinkTimeline
        phase={failed && !linked ? 'failed' : probed ? 'picking' : 'linking'}
        progress={{ probeId: 'demo', step, elapsedMs: 0 }}
        candidates={probed && two ? CANDIDATES : probed ? [selected] : []}
        selected={probed ? selected : null}
        linked={linked}
        onSelect={setSelected}
        deviceLabel="Thor301"
        testIDPrefix="demo-link"
      />
    </ShowcaseCard>
  )
}
