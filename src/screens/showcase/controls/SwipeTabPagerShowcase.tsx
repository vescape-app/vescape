import { useCallback, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useSharedValue } from 'react-native-reanimated'
import {
  BatteryHighIcon,
  BellRingingIcon,
  PlayIcon,
  StarIcon,
  StopIcon,
} from 'phosphor-react-native'

import { Card } from '@/components/base/Card'
import { Text } from '@/components/base/Text'
import { PillSelector, PillSelectorItem } from '@/components/controls/PillSelector'
import { SwipeTabPager } from '@/components/controls/SwipeTabPager'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ToggleRow } from '@/components/dev/ShowcaseControls'
import { theme } from '@/constants/theme'

const DEMO_TABS = [
  {
    id: 'common',
    label: 'Common',
    icon: StarIcon,
    color: theme.palette.mint,
    lines: ['Swipe left or right to move between sections while the tab bar follows along.'],
  },
  {
    id: 'startup',
    label: 'Startup',
    icon: PlayIcon,
    color: theme.palette.sky,
    lines: [
      'A taller section with several settings rows to show height transitions.',
      'Startup pitch tolerance: 3.0°',
      'Simple start: Enabled',
      'Click-in assist: 15%',
    ],
  },
  {
    id: 'stop',
    label: 'Stop',
    icon: StopIcon,
    color: theme.palette.purple,
    lines: ['A compact section with only one line of content.'],
  },
  {
    id: 'alerts',
    label: 'Pushback Alerts',
    icon: BellRingingIcon,
    color: theme.palette.amber,
    lines: [
      'Tap a distant tab to slide directly from that direction.',
      'Duty pushback: 80%',
      'High voltage alert: 84.5 V',
    ],
  },
  {
    id: 'battery',
    label: 'Battery',
    icon: BatteryHighIcon,
    color: theme.palette.green,
    lines: ['Swiping past the first or last tab resists gently and springs back.'],
  },
] as const

const TAB_IDS = DEMO_TABS.map((tab) => tab.id)

export function SwipeTabPagerShowcase() {
  const [activeTabId, setActiveTabId] = useState<string>(DEMO_TABS[0].id)
  const [clipOverflow, setClipOverflow] = useState(true)
  const [lazy, setLazy] = useState(true)
  const [preloadNeighbors, setPreloadNeighbors] = useState(true)
  const progress = useSharedValue(0)

  const controls = (
    <>
      <ToggleRow label="clipOverflow" value={clipOverflow} onToggle={setClipOverflow} />
      <ToggleRow label="lazy" value={lazy} onToggle={setLazy} />
      <ToggleRow label="preloadNeighbors" value={preloadNeighbors} onToggle={setPreloadNeighbors} />
    </>
  )

  const renderTab = useCallback((tabId: string) => {
    const tab = DEMO_TABS.find((item) => item.id === tabId)
    if (!tab) return null
    return (
      <Card raised padding="md" style={styles.pageCard}>
        <Text variant="label" weight="700">
          {tab.label}
        </Text>
        {tab.lines.map((line) => (
          <Text key={line} variant="paragraph" tone="secondary">
            {line}
          </Text>
        ))}
      </Card>
    )
  }, [])

  return (
    <ShowcaseCard name="SwipeTabPager" controls={controls}>
      <View style={styles.container}>
        <PillSelector
          activeId={activeTabId}
          progress={progress}
          showFullLabel
          dynamicWidth
          centerActive
          variant="lightTabs"
        >
          {DEMO_TABS.map((tab) => (
            <PillSelectorItem
              key={tab.id}
              id={tab.id}
              label={tab.label}
              icon={tab.icon}
              color={tab.color}
              onPress={() => setActiveTabId(tab.id)}
            />
          ))}
        </PillSelector>

        <SwipeTabPager
          tabIds={TAB_IDS}
          activeTabId={activeTabId}
          progress={progress}
          onSelectTabId={setActiveTabId}
          bleedHorizontal={0}
          horizontalPadding={0}
          clipOverflow={clipOverflow}
          lazy={lazy}
          preloadNeighbors={preloadNeighbors}
          renderTab={renderTab}
        />
      </View>
    </ShowcaseCard>
  )
}

const styles = StyleSheet.create({
  container: {
    gap: 10,
  },
  pageCard: { gap: 6 },
})
