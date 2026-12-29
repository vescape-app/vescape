import { useState } from 'react'
import { View } from 'react-native'

import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ToggleRow } from '@/components/dev/ShowcaseControls'
import { BoardLightsSwitches } from '@/modules/board/components/BoardLightsControl'

export function BoardLightsShowcase() {
  const [enabled, setEnabled] = useState(false)
  const [headlightsEnabled, setHeadlights] = useState(true)
  const [connected, setConnected] = useState(true)
  const [mainPinned, setMainPinned] = useState(true)
  const [headlightPinned, setHeadlightPinned] = useState(true)
  const [narrow, setNarrow] = useState(false)
  const controls = [
    ...(mainPinned ? (['main-lights'] as const) : []),
    ...(headlightPinned ? (['headlight'] as const) : []),
  ]
  const lights = {
    enabled: connected ? enabled : null,
    headlightsEnabled: connected ? headlightsEnabled : null,
    setLights: setEnabled,
    setHeadlights,
    error: null,
  }

  return (
    <ShowcaseCard
      name="Board lights"
      controls={
        <>
          <ToggleRow label="Board connected" value={connected} onToggle={setConnected} />
          <ToggleRow label="Pin lights" value={mainPinned} onToggle={setMainPinned} />
          <ToggleRow label="Pin headlight" value={headlightPinned} onToggle={setHeadlightPinned} />
          <ToggleRow label="Narrow layout" value={narrow} onToggle={setNarrow} />
        </>
      }
    >
      {controls.length > 0 && (
        <BoardLightsSwitches
          enabled={connected}
          compactSize={54}
          controls={controls}
          lights={lights}
        />
      )}
      <View style={{ width: '100%', maxWidth: narrow ? 320 : undefined }}>
        <BoardLightsSwitches enabled={connected} lights={lights} />
      </View>
    </ShowcaseCard>
  )
}
