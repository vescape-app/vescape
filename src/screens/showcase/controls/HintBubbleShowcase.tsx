import { InfoIcon } from 'phosphor-react-native'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { IconButton } from '@/components/base/IconButton'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow } from '@/components/dev/ShowcaseControls'
import { HintBubble } from '@/components/overlays/HintBubble'
import { useTimedHint } from '@/components/overlays/useTimedHint'
import { theme } from '@/constants/theme'

const BUTTON_SIZE = 54
const ACCENTS = {
  red: theme.palette.red,
  sky: theme.palette.sky,
  amber: theme.palette.amber,
  neutral: { color: theme.neutral.textSecondary, text: theme.neutral.textPrimary },
} as const

export function HintBubbleShowcase() {
  const [side, setSide] = useState<'left' | 'right'>('right')
  const [accent, setAccent] = useState<keyof typeof ACCENTS>('red')
  const { hint, showHint } = useTimedHint()

  return (
    <ShowcaseCard
      name="HintBubble"
      controls={
        <>
          <ChipRow
            label="side"
            options={['left', 'right']}
            selected={side}
            onSelect={(v) => setSide(v as typeof side)}
          />
          <ChipRow
            label="accent"
            options={Object.keys(ACCENTS)}
            selected={accent}
            onSelect={(v) => setAccent(v as typeof accent)}
          />
        </>
      }
    >
      <View style={[styles.preview, side === 'left' && styles.previewLeft]}>
        <View collapsable={false}>
          <IconButton
            icon={InfoIcon}
            size="lg"
            onPress={() =>
              showHint({
                text: 'Tells what just changed',
                accent: ACCENTS[accent],
                centerY: BUTTON_SIZE / 2,
              })
            }
          />
          <HintBubble hint={hint} side={side} offset={BUTTON_SIZE + 10} />
        </View>
      </View>
    </ShowcaseCard>
  )
}

const styles = StyleSheet.create({
  preview: { alignItems: 'flex-start', paddingVertical: 12 },
  previewLeft: { alignItems: 'flex-end' },
})
