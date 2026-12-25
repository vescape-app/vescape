import { StyleSheet, View } from 'react-native'
import { Text } from '@/components/base/Text'
import { useEffect, useRef, useState } from 'react'

import { UsersThreeIcon } from 'phosphor-react-native'
import { Button } from '@/components/base/Button'
import { FloatingSheet } from '@/components/overlays/AnchoredSheet'
import { ContextualHelp } from '@/components/overlays/ContextualHelp'
import { EdgeDrawer } from '@/components/overlays/EdgeDrawer'
import { useTriggerRef } from '@/components/overlays/measureTrigger'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow, OpenButton, ToggleRow } from '@/components/dev/ShowcaseControls'
import { HistoryTabs } from '@/modules/history/components/HistoryTabs'
import { theme } from '@/constants/theme'

interface EdgeDrawerPositionShowcaseProps {
  edge: 'auto' | 'top' | 'bottom'
  name: string
  description: string
}

export function EdgeDrawerPositionShowcase({
  edge,
  name,
  description,
}: EdgeDrawerPositionShowcaseProps) {
  const triggerRef = useTriggerRef()
  const [visible, setVisible] = useState(false)
  const [allowClose, setAllowClose] = useState(true)
  const dragInstruction =
    edge === 'top'
      ? 'Scroll to the end, then continue upward to move the whole drawer out.'
      : edge === 'bottom'
        ? 'At the top of the list, drag downward to move the whole drawer out.'
        : 'Scroll to the dismiss-side edge, then continue dragging to move the whole drawer out.'

  return (
    <ShowcaseCard
      name={name}
      controls={
        <View ref={triggerRef} collapsable={false} style={styles.trigger}>
          <OpenButton label={`Open ${edge}`} onPress={() => setVisible(true)} />
        </View>
      }
    >
      <Text style={styles.previewHint}>{description}</Text>
      <EdgeDrawer
        visible={visible}
        triggerRef={triggerRef}
        edge={edge}
        beforeClose={async () => allowClose}
        title={`${edge[0].toUpperCase()}${edge.slice(1)} drawer`}
        icon={UsersThreeIcon}
        onClose={() => setVisible(false)}
      >
        <ToggleRow label="Allow dismissal" value={allowClose} onToggle={setAllowClose} />
        <View style={styles.tile}>
          <Text style={styles.tileText}>{dragInstruction}</Text>
        </View>
        <View style={styles.tile}>
          <Text style={styles.tileText}>Release early to test spring-back.</Text>
        </View>
      </EdgeDrawer>
    </ShowcaseCard>
  )
}

const LONG_CONTENT_SECTIONS = [
  {
    title: 'How the gesture works',
    body: 'This drawer contains ordinary text instead of a stack of controls. Scroll it exactly like a regular scroll view. The content should remain under your finger and preserve normal momentum.',
  },
  {
    title: 'Scrolling through content',
    body: 'While there is more text below, vertical gestures belong to the content. The surrounding drawer remains fixed in place. Slow drags, quick flicks, and stopping midway should all behave like normal list scrolling.',
  },
  {
    title: 'Reaching the boundary',
    body: 'At the end of the article there is nowhere left for the content to scroll. Keep dragging toward the edge the drawer opened from and the gesture transfers to the complete drawer instead.',
  },
  {
    title: 'Moving the window',
    body: 'After the transfer, the title, text, grabber, and backdrop move together. The drawer tracks the finger directly rather than waiting for a swipe threshold before showing any movement.',
  },
  {
    title: 'Fling behavior',
    body: 'Release with enough velocity and the drawer continues off-screen. Release early with little velocity and it returns to its open position. This is the same interaction model used by system notification panels.',
  },
  {
    title: 'End of example',
    body: 'You are now at the dismiss boundary. Keep dragging to push the entire window out of view and close it.',
  },
] as const

const LONG_CONTENT_PASSES = 4
const LONG_CONTENT_ARTICLE = Array.from({ length: LONG_CONTENT_PASSES }, (_pass, passIndex) =>
  LONG_CONTENT_SECTIONS.map((section) => ({
    key: `${passIndex}-${section.title}`,
    ...section,
  })),
).flat()

export function EdgeDrawerLongContentShowcase() {
  const triggerRef = useTriggerRef()
  const [visible, setVisible] = useState(false)

  return (
    <ShowcaseCard
      name="EdgeDrawer: long scrolling content"
      controls={
        <View ref={triggerRef} collapsable={false} style={styles.trigger}>
          <OpenButton label="Open long content" onPress={() => setVisible(true)} />
        </View>
      }
    >
      <Text style={styles.previewHint}>
        Regular text scrolls first; a drag at the end moves the complete drawer out.
      </Text>
      <EdgeDrawer
        visible={visible}
        triggerRef={triggerRef}
        title="Gesture guide"
        onClose={() => setVisible(false)}
      >
        <View style={styles.article}>
          <Text style={styles.articleLead}>
            Scroll this full article, then continue the same motion at the end.
          </Text>
          {LONG_CONTENT_ARTICLE.map((section) => (
            <View key={section.key} style={styles.articleSection}>
              <Text style={styles.articleTitle}>{section.title}</Text>
              <Text style={styles.articleBody}>{section.body}</Text>
            </View>
          ))}
        </View>
      </EdgeDrawer>
    </ShowcaseCard>
  )
}

const VIRTUALIZED_ROWS = Array.from({ length: 100 }, (_, index) => ({
  id: `virtualized-${index}`,
  label: `Virtualized row ${index + 1}`,
}))

export function EdgeDrawerResizeShowcase({ edge }: { edge: 'top' | 'bottom' }) {
  const triggerRef = useTriggerRef()
  const [visible, setVisible] = useState(false)
  const [page, setPage] = useState<'Long' | 'Short' | 'Empty'>('Long')
  const rows =
    page === 'Long' ? VIRTUALIZED_ROWS : VIRTUALIZED_ROWS.slice(0, page === 'Short' ? 3 : 0)

  return (
    <ShowcaseCard
      name={`EdgeDrawer: ${edge} resize and dismissal`}
      controls={
        <View ref={triggerRef} collapsable={false} style={styles.trigger}>
          <OpenButton
            label={`Open ${edge} controls`}
            onPress={() => {
              setPage('Long')
              setVisible(true)
            }}
          />
        </View>
      }
    >
      <Text style={styles.previewHint}>
        Swap long, short, and empty pages while open. Scroll the list, pull a little to spring back,
        or drag the grabber to close. The header and close button stay reachable.
      </Text>
      <EdgeDrawer
        visible={visible}
        triggerRef={triggerRef}
        edge={edge}
        testID="edge-drawer-controls"
        backdropTestID="edge-drawer-controls-backdrop"
        contentPageKey={page}
        header={
          <View style={styles.pageControls}>
            {(['Long', 'Short', 'Empty'] as const).map((label) => (
              <Button
                key={label}
                label={label}
                size="sm"
                variant={page === label ? 'primary' : 'secondary'}
                onPress={() => setPage(label)}
              />
            ))}
          </View>
        }
        stickyFooter={<Button label="Close controls" onPress={() => setVisible(false)} />}
        onClose={() => setVisible(false)}
        virtualizedContent={{
          data: rows,
          empty: <Text style={styles.tileText}>No rows on this page</Text>,
          getItemLayout: (_data, index) => ({ index, length: 72, offset: index * 80 }),
          keyExtractor: (item) => (item as (typeof VIRTUALIZED_ROWS)[number]).id,
          renderItem: renderVirtualizedRow,
          separator: VirtualizedRowSeparator,
        }}
      />
    </ShowcaseCard>
  )
}

function renderVirtualizedRow({ item }: { item: unknown }) {
  return (
    <View style={[styles.tile, { height: 72 }]}>
      <Text style={styles.tileText}>{(item as (typeof VIRTUALIZED_ROWS)[number]).label}</Text>
    </View>
  )
}

export function EdgeDrawerVirtualizedShowcase() {
  const triggerRef = useTriggerRef()
  const [visible, setVisible] = useState(false)
  const [customHeader, setCustomHeader] = useState(true)
  const [footer, setFooter] = useState(false)
  const [tab, setTab] = useState<'history' | 'favorites'>('history')

  const focusedIndex = tab === 'history' ? 79 : 3

  return (
    <ShowcaseCard
      name="EdgeDrawer: virtualized list"
      controls={
        <>
          <ToggleRow label="tab header" value={customHeader} onToggle={setCustomHeader} />
          <ToggleRow label="sticky footer" value={footer} onToggle={setFooter} />
          <View ref={triggerRef} collapsable={false} style={styles.trigger}>
            <OpenButton label="Open at row 80" onPress={() => setVisible(true)} />
          </View>
        </>
      }
    >
      <Text style={styles.previewHint}>
        Opens at row 80 outside the initial render window. Tabs stay mounted while content swaps.
        Header, grabber, and footer stay on screen; drag the grabber toward the edge to close. The
        star tab holds 5 rows: switching to it and back must leave the drawer fully opaque.
      </Text>
      <EdgeDrawer
        visible={visible}
        triggerRef={triggerRef}
        title="Virtualized rows"
        header={customHeader ? <HistoryTabs tab={tab} onSelectTab={setTab} /> : undefined}
        contentPageKey={tab}
        stickyFooter={
          footer ? (
            <Button label="Footer action" variant="secondary" onPress={() => setVisible(false)} />
          ) : undefined
        }
        onClose={() => setVisible(false)}
        virtualizedContent={{
          data: tab === 'history' ? VIRTUALIZED_ROWS : VIRTUALIZED_ROWS.slice(0, 5),
          initialFocus: { offset: focusedIndex * 80, height: 72 },
          getItemLayout: (_data, index) => ({ index, length: 72, offset: index * 80 }),
          keyExtractor: (item) => (item as (typeof VIRTUALIZED_ROWS)[number]).id,
          renderItem: renderVirtualizedRow,
          separator: VirtualizedRowSeparator,
        }}
      />
    </ShowcaseCard>
  )
}

function VirtualizedRowSeparator() {
  return <View style={styles.virtualizedSeparator} />
}

const LATE_ROWS = VIRTUALIZED_ROWS.slice(0, 3)
const LATE_ROW_INTERVAL_MS = 120

export function EdgeDrawerLateRowsShowcase() {
  const triggerRef = useTriggerRef()
  const [visible, setVisible] = useState(false)
  const [tab, setTab] = useState<'history' | 'favorites'>('history')
  const [loaded, setLoaded] = useState(0)

  useEffect(() => {
    if (!visible) return
    setLoaded(0)
    const timers = LATE_ROWS.map((_, index) =>
      setTimeout(() => setLoaded(index + 1), LATE_ROW_INTERVAL_MS * (index + 1)),
    )
    return () => timers.forEach(clearTimeout)
  }, [visible])

  return (
    <ShowcaseCard
      name="EdgeDrawer: late rows"
      controls={
        <View ref={triggerRef} collapsable={false} style={styles.trigger}>
          <OpenButton label="Open short list" onPress={() => setVisible(true)} />
        </View>
      }
    >
      <Text style={styles.previewHint}>
        Three rows arrive one by one after opening; the star tab is empty. The drawer must open
        fully opaque and stay so after switching tabs.
      </Text>
      <EdgeDrawer
        visible={visible}
        triggerRef={triggerRef}
        header={<HistoryTabs tab={tab} onSelectTab={setTab} />}
        testID="edge-drawer-late-rows"
        contentPageKey={tab}
        onClose={() => setVisible(false)}
        virtualizedContent={{
          data: tab === 'history' ? LATE_ROWS.slice(0, loaded) : [],
          getItemLayout: (_data, index) => ({ index, length: 72, offset: index * 80 }),
          keyExtractor: (item) => (item as (typeof VIRTUALIZED_ROWS)[number]).id,
          renderItem: renderVirtualizedRow,
          separator: VirtualizedRowSeparator,
        }}
      />
    </ShowcaseCard>
  )
}

export function EdgeDrawerInitialFocusShowcase() {
  const triggerRef = useTriggerRef()
  const focusedRowRef = useRef<View>(null)
  const [visible, setVisible] = useState(false)
  const [expanded, setExpanded] = useState(false)

  useEffect(() => {
    if (!visible) return
    const timer = setTimeout(() => setExpanded(true), 300)
    return () => clearTimeout(timer)
  }, [visible])

  return (
    <ShowcaseCard
      name="EdgeDrawer: initial focus"
      controls={
        <View
          ref={triggerRef}
          collapsable={false}
          testID="edge-drawer-focus-open"
          style={styles.trigger}
        >
          <OpenButton
            label="Open focused content"
            onPress={() => {
              setExpanded(false)
              setVisible(true)
            }}
          />
        </View>
      }
    >
      <Text style={styles.previewHint}>
        A long bottom drawer opens with row 1 inside the visible area. Automatic close remains
        committed if another gesture reaches the drawer while it is moving.
      </Text>
      <EdgeDrawer
        visible={visible}
        triggerRef={triggerRef}
        edge="bottom"
        title={expanded ? 'Focused list expanded' : 'Focused list'}
        initialFocusRef={focusedRowRef}
        onClose={() => setVisible(false)}
      >
        <Button
          label="Close automatically"
          variant="secondary"
          size="sm"
          onPress={() => setVisible(false)}
        />
        <View style={styles.focusList}>
          {Array.from({ length: expanded ? 24 : 12 }, (_, index) => {
            const focused = index === 0
            return (
              <View
                ref={focused ? focusedRowRef : undefined}
                key={index}
                style={[styles.tile, focused && styles.focusedTile]}
              >
                <Text
                  testID={focused ? 'edge-drawer-focused-row' : undefined}
                  style={styles.tileText}
                >
                  {focused ? 'Selected row 1' : `Row ${index + 1}`}
                </Text>
              </View>
            )
          })}
        </View>
      </EdgeDrawer>
    </ShowcaseCard>
  )
}

export function FloatingSheetShowcase() {
  const triggerRef = useTriggerRef()
  const [visible, setVisible] = useState(false)

  return (
    <ShowcaseCard
      name="FloatingSheet"
      controls={
        <View ref={triggerRef} collapsable={false} style={styles.trigger}>
          <OpenButton onPress={() => setVisible(true)} />
        </View>
      }
    >
      <Text style={styles.previewHint}>Compact popover centered under its trigger</Text>
      <FloatingSheet
        visible={visible}
        triggerRef={triggerRef}
        matchTriggerWidth={false}
        minWidth={220}
        onClose={() => setVisible(false)}
      >
        <View style={styles.tile}>
          <Text style={styles.tileText}>Option one</Text>
        </View>
        <View style={styles.tile}>
          <Text style={styles.tileText}>Option two</Text>
        </View>
      </FloatingSheet>
    </ShowcaseCard>
  )
}

const CONTEXTUAL_HELP_SHORT = [
  'Privacy Zones hide your location inside an area you mark on a saved Place.',
  '',
  '- Ride recording drops GPS points inside the zone.',
  '- Public Ride pauses live position sharing until you leave the zone.',
].join('\n')

const CONTEXTUAL_HELP_LONG = [
  'Use a contextual guide when a feature has rules that are easier to read in plain language than to guess from controls alone.',
  '',
  '## How the drawer behaves',
  '',
  '- The guide stays local to the app and opens without a network connection.',
  '- Longer articles scroll smoothly inside the drawer before a drag at the edge dismisses it.',
  '- Tapping the title, tapping the backdrop, pressing the back button, or tapping **Got it** returns directly to the previous view.',
  '',
  '## Formatting support',
  '',
  'Because the body uses the shared native **Markdown** renderer, feature modules can combine headings, *emphasis*, bullet lists, and callouts without custom layout code.',
  '',
  '> Keep copy focused on what the rider sees and controls, not internal protocol details.',
  '',
  '## Accessibility and small screens',
  '',
  '- Every paragraph and list item wraps naturally with larger system text sizes.',
  '- Both the trigger button and the drawer header expose clear labels for screen readers.',
  '- Closing the guide leaves underlying screen state untouched.',
].join('\n')

type HelpSample = 'short' | 'long'

export function ContextualHelpShowcase() {
  const [sample, setSample] = useState<HelpSample>('short')
  const [edge, setEdge] = useState<'bottom' | 'top'>('bottom')

  return (
    <ShowcaseCard
      name="ContextualHelp"
      controls={
        <>
          <ChipRow
            label="content"
            options={['short', 'long']}
            selected={sample}
            onSelect={(value) => setSample(value as HelpSample)}
          />
          <ChipRow
            label="edge"
            options={['bottom', 'top']}
            selected={edge}
            onSelect={(value) => setEdge(value as 'bottom' | 'top')}
          />
        </>
      }
    >
      <Text style={styles.previewHint}>
        Reusable offline guide trigger and scrollable native drawer with local Markdown copy.
      </Text>
      <ContextualHelp
        title={sample === 'short' ? 'Privacy Zones' : 'Contextual guides'}
        content={sample === 'short' ? CONTEXTUAL_HELP_SHORT : CONTEXTUAL_HELP_LONG}
        edge={edge}
        testID="showcase-contextual-help-trigger"
        drawerTestID="showcase-contextual-help-drawer"
      />
    </ShowcaseCard>
  )
}

const styles = StyleSheet.create({
  article: { gap: 28, paddingHorizontal: 10, paddingBottom: 24 },
  articleBody: {
    color: theme.neutral.textSecondary,
    fontSize: 15,
    lineHeight: 24,
  },
  articleLead: {
    color: theme.neutral.textPrimary,
    fontSize: 18,
    lineHeight: 27,
    fontWeight: '600',
  },
  articleSection: { gap: 8 },
  articleTitle: {
    color: theme.neutral.textPrimary,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
  },
  focusList: { gap: 8 },
  pageControls: { flexDirection: 'row', gap: 8, justifyContent: 'center' },
  focusedTile: { borderColor: theme.palette.sky.color },
  previewHint: { color: theme.neutral.textDim, fontSize: 12, fontStyle: 'italic' },
  tile: {
    backgroundColor: theme.neutral.surfaceDeep,
    borderColor: theme.neutral.border,
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
  },
  tileText: { color: theme.neutral.textSecondary, fontSize: 14 },
  trigger: { alignSelf: 'flex-start' },
  virtualizedSeparator: { height: 8 },
})
