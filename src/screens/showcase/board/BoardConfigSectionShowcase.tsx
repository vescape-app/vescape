import { useState } from 'react'

import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow, ToggleRow } from '@/components/dev/ShowcaseControls'
import { BoardConfigSection } from '@/modules/board/components/BoardConfigSection'
import { FOOTPAD_CONFIG_ROWS, STATE_CONFIG_ROWS } from '@/modules/board/constants/boardConfigRows'
import { MOTOR_TEMP_CONFIG_ROWS } from '@/modules/board/constants/motorConfigRows'

const CONFIG_SECTION_VALUES = {
  freshness: 'fresh',
  values: { l_temp_motor_start: 80, l_temp_motor_end: 90 },
} as const

export function BoardConfigSectionShowcase() {
  const [state, setState] = useState('fresh')
  const [variant, setVariant] = useState<'plain' | 'card'>('plain')
  const [showFreshness, setShowFreshness] = useState(true)
  const [showDescriptions, setShowDescriptions] = useState(true)

  return (
    <ShowcaseCard
      name="BoardConfigSection"
      controls={
        <>
          <ChipRow
            label="variant"
            options={['plain', 'card']}
            selected={variant}
            onSelect={(next) => setVariant(next as 'plain' | 'card')}
          />
          <ChipRow
            label="state"
            options={['fresh', 'last known', 'empty']}
            selected={state}
            onSelect={setState}
          />
          <ToggleRow label="show freshness" value={showFreshness} onToggle={setShowFreshness} />
          <ToggleRow
            label="show descriptions"
            value={showDescriptions}
            onToggle={setShowDescriptions}
          />
        </>
      }
    >
      <BoardConfigSection
        variant={variant}
        showFreshness={showFreshness}
        title="Motor config"
        rows={MOTOR_TEMP_CONFIG_ROWS}
        values={
          state === 'empty'
            ? null
            : { ...CONFIG_SECTION_VALUES, freshness: state === 'fresh' ? 'fresh' : 'last-known' }
        }
        empty="No motor config read from this board yet. Connect it to read its cutoffs."
      />
      <BoardConfigSection
        variant={variant}
        title="Footpad and dismount"
        showDescriptions={showDescriptions}
        showFreshness={false}
        rows={FOOTPAD_CONFIG_ROWS.filter((row) =>
          ['fault_is_dual_switch', 'fault_delay_switch_full', 'enable_quickstop'].includes(row.id),
        )}
        values={{
          freshness: 'fresh',
          values: { fault_is_dual_switch: 1, fault_delay_switch_full: 600, enable_quickstop: 0 },
        }}
      />
      <BoardConfigSection
        variant={variant}
        title="Startup"
        showDescriptions={showDescriptions}
        showFreshness={false}
        rows={STATE_CONFIG_ROWS.filter((row) =>
          ['startup_simplestart_enabled', 'startup_pushstart_enabled'].includes(row.id),
        )}
        values={{
          freshness: 'fresh',
          values: { startup_simplestart_enabled: 1, startup_pushstart_enabled: 0 },
        }}
      />
    </ShowcaseCard>
  )
}
