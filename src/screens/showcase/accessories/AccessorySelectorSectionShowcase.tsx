import { useState } from 'react'
import { View } from 'react-native'

import { Text } from '@/components/base/Text'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow, ToggleRow } from '@/components/dev/ShowcaseControls'
import {
  AccessorySelectorSection,
  type AccessorySelectorItem,
} from '@/modules/accessories/components/AccessorySelectorSection'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import type { AccessoryLinkPhase } from 'vescape-core'

const PHASES: AccessoryLinkPhase[] = [
  'connected',
  'connecting',
  'handshaking',
  'unavailable',
  'incompatible',
  'idle',
]

export function AccessorySelectorSectionShowcase() {
  const styles = useStyles()
  const [phase, setPhase] = useState<AccessoryLinkPhase>('connected')
  const [empty, setEmpty] = useState(false)
  const [needsSetup, setNeedsSetup] = useState(false)
  const [lastAction, setLastAction] = useState('Tap a row to see its action here.')

  const accessories: AccessorySelectorItem[] = empty
    ? []
    : [
        {
          accessoryId: 'clearance-1',
          name: 'Clearance sensor',
          detail: 'v0.1.0',
          phase,
          needsSetup,
        },
        {
          accessoryId: 'light-1',
          name: 'Rear light',
          detail: 'v0.2.1',
          phase: 'connecting',
        },
      ]

  return (
    <ShowcaseCard
      name="AccessorySelectorSection"
      controls={
        <>
          <ChipRow
            label="phase"
            options={PHASES}
            selected={phase}
            onSelect={(next) => setPhase(next as AccessoryLinkPhase)}
          />
          <ToggleRow label="first needs setup" value={needsSetup} onToggle={setNeedsSetup} />
          <ToggleRow label="no accessories yet" value={empty} onToggle={setEmpty} />
        </>
      }
    >
      <View style={styles.sheet}>
        <AccessorySelectorSection
          accessories={accessories}
          onSelectAccessory={(id) => setLastAction(`Open accessory ${id}`)}
        />
      </View>
      <Text variant="caption" tone="muted" weight="600" style={styles.action}>
        {lastAction}
      </Text>
    </ShowcaseCard>
  )
}

const useStyles = createThemedStyles((t) => ({
  sheet: {
    alignSelf: 'stretch',
    padding: 12,
    gap: 12,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: t.neutral.border,
    backgroundColor: t.alpha(t.neutral.bg, 0.85),
    overflow: 'hidden',
  },
  action: { textAlign: 'center', paddingTop: 8 },
}))
