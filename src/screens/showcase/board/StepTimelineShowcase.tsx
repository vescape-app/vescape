import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { CloudCheckIcon, DownloadSimpleIcon, PackageIcon, PlugIcon } from 'phosphor-react-native'

import { StepTimeline, type StepState, type TimelineStep } from '@/components/base/StepTimeline'
import { Text } from '@/components/base/Text'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow, ToggleRow } from '@/components/dev/ShowcaseControls'
import { theme } from '@/constants/theme'

const TIMELINE_ICONS = [PlugIcon, DownloadSimpleIcon, PackageIcon, CloudCheckIcon]
const TIMELINE_LABELS = ['Connect', 'Download', 'Install', 'Verify']
const TIMELINE_CAPTIONS = [
  'Opening the connection',
  'Fetching the payload',
  'Writing files to disk',
  'Checking the signature',
]

function buildDemoSteps(
  reach: number,
  part: number,
  failed: boolean,
  content: boolean,
): TimelineStep[] {
  return TIMELINE_LABELS.map((label, i): TimelineStep => {
    let state: StepState = i < reach ? 'done' : i === reach ? 'active' : 'pending'
    if (failed && i === reach) state = 'failed'
    return {
      key: label,
      icon: TIMELINE_ICONS[i],
      label,
      caption: state === 'done' ? 'Done' : TIMELINE_CAPTIONS[i],
      content:
        content && state === 'done' && i === 0 ? (
          <View style={styles.timelineContentDemo}>
            <Text style={styles.timelineContentDemoText}>Inline step content</Text>
          </View>
        ) : undefined,
      state,
      progress: { done: part, parts: 3 },
    }
  })
}

export function StepTimelineShowcase() {
  const [reach, setReach] = useState('2')
  const [part, setPart] = useState('0')
  const [failed, setFailed] = useState(false)
  const [content, setContent] = useState(false)

  return (
    <ShowcaseCard
      name="StepTimeline"
      controls={
        <>
          <ChipRow
            label="reach"
            options={['0', '1', '2', '3', '4']}
            selected={reach}
            onSelect={setReach}
          />
          <ChipRow label="part" options={['0', '1', '2']} selected={part} onSelect={setPart} />
          <ToggleRow label="failed" value={failed} onToggle={setFailed} />
          <ToggleRow label="content" value={content} onToggle={setContent} />
        </>
      }
    >
      <StepTimeline steps={buildDemoSteps(Number(reach), Number(part), failed, content)} />
    </ShowcaseCard>
  )
}

const styles = StyleSheet.create({
  timelineContentDemo: {
    backgroundColor: theme.neutral.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.neutral.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  timelineContentDemoText: {
    color: theme.neutral.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
})
