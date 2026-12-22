import { useState } from 'react'

import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow } from '@/components/dev/ShowcaseControls'
import { BoardConfigRoute } from '@/modules/board/components/BoardConfigRoute'
import {
  boardConfigRouteView,
  type BoardConfigRouteState,
} from '@/modules/board/lib/boardConfigRouteView'

const LIVE: BoardConfigRouteState = {
  phase: 'connected',
  savedAgo: '2h ago',
  canEdit: true,
  readFailed: false,
  saving: false,
  pendingCount: 0,
}

const STATES: Record<string, BoardConfigRouteState> = {
  'not connected': { ...LIVE, phase: 'idle', canEdit: false },
  'nothing saved': { ...LIVE, phase: 'idle', canEdit: false, savedAgo: null },
  connecting: { ...LIVE, phase: 'connecting', canEdit: false },
  reading: { ...LIVE, canEdit: false },
  'read failed': { ...LIVE, canEdit: false, readFailed: true },
  'up to date': LIVE,
  'not saved yet': { ...LIVE, pendingCount: 3 },
  saving: { ...LIVE, pendingCount: 3, saving: true },
}

export function BoardConfigRouteShowcase() {
  const [selected, setSelected] = useState('not connected')
  const state = STATES[selected] ?? LIVE
  return (
    <ShowcaseCard
      name="BoardConfigRoute"
      controls={
        <ChipRow
          label="state"
          options={Object.keys(STATES)}
          selected={selected}
          onSelect={setSelected}
        />
      }
    >
      <BoardConfigRoute view={boardConfigRouteView(state)} />
    </ShowcaseCard>
  )
}
