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

import { Text } from '@/components/base/Text'
import { PillSelector, PillSelectorItem } from '@/components/controls/PillSelector'
import { SwipeTabPager } from '@/components/controls/SwipeTabPager'
import { Switch } from '@/components/controls/Switch'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { theme } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'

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
  const neutral = useResolvedNeutralColors()
  const [activeTabId, setActiveTabId] = useState<string>(DEMO_TABS[0].id)
  const [clipOverflow, setClipOverflow] = useState(true)
  const [lazy, setLazy] = useState(true)
  const [preloadNeighbors, setPreloadNeighbors] = useState(true)
  const progress = useSharedValue(0)

  const controls = (
    <View style={styles.controlsGrid}>
      <View style={styles.controlRow}>
        <Text style={[styles.controlLabel, { color: neutral.textSecondary }]}>clipOverflow</Text>
        <Switch value={clipOverflow} onValueChange={setClipOverflow} />
      </View>
      <View style={styles.controlRow}>
        <Text style={[styles.controlLabel, { color: neutral.textSecondary }]}>lazy</Text>
        <Switch value={lazy} onValueChange={setLazy} />
      </View>
      <View style={styles.controlRow}>
        <Text style={[styles.controlLabel, { color: neutral.textSecondary }]}>
          preloadNeighbors
        </Text>
        <Switch value={preloadNeighbors} onValueChange={setPreloadNeighbors} />
      </View>
    </View>
  )

  const renderTab = useCallback(
    (tabId: string) => {
      const tab = DEMO_TABS.find((item) => item.id === tabId)
      if (!tab) return null
      return (
        <View
          style={[
            styles.pageCard,
            { backgroundColor: neutral.surface, borderColor: neutral.border },
          ]}
        >
          <Text style={[styles.pageTitle, { color: neutral.textPrimary }]}>{tab.label}</Text>
          {tab.lines.map((line) => (
            <Text key={line} style={[styles.pageBody, { color: neutral.textSecondary }]}>
              {line}
            </Text>
          ))}
        </View>
      )
    },
    [neutral.border, neutral.surface, neutral.textPrimary, neutral.textSecondary],
  )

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
  controlsGrid: {
    gap: 8,
  },
  controlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  controlLabel: {
    fontSize: 13,
    fontFamily: 'monospace',
  },
  pageCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 6,
  },
  pageTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  pageBody: {
    fontSize: 13,
    lineHeight: 19,
  },
})
