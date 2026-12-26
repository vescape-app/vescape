import { View } from 'react-native'
import { Text } from '@/components/base/Text'
import { useEffect, useState } from 'react'

import { UsersThreeIcon } from 'phosphor-react-native'
import { Button } from '@/components/base/Button'
import { InfoModal } from '@/components/modals/InfoModal'
import { EdgeDrawer } from '@/components/overlays/EdgeDrawer'
import { useOverlay } from '@/components/overlays/useOverlay'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { OpenButton } from '@/components/dev/ShowcaseControls'
import { ToggleRow } from '@/components/dev/ShowcaseControls'
import { HistoryTabs } from '@/modules/history/components/HistoryTabs'
import { createThemedStyles } from '@/hooks/createThemedStyles'

interface EdgeDrawerPositionShowcaseProps {
  edge: 'top' | 'bottom'
  name: string
  description: string
}

export function EdgeDrawerPositionShowcase({
  edge,
  name,
  description,
}: EdgeDrawerPositionShowcaseProps) {
  const styles = useStyles()
  const drawer = useOverlay()
  const [allowClose, setAllowClose] = useState(true)
  const dragInstruction =
    edge === 'top'
      ? 'Scroll to the end, then continue upward to move the whole drawer out.'
      : 'At the top of the list, drag downward to move the whole drawer out.'

  return (
    <ShowcaseCard
      name={name}
      controls={<OpenButton label={`Open ${edge}`} onPress={() => drawer.open()} />}
    >
      <Text variant="hint" tone="dim" style={styles.previewHint}>
        {description}
      </Text>
      <EdgeDrawer
        {...drawer.props}
        edge={edge}
        beforeClose={async () => allowClose}
        title={`${edge[0].toUpperCase()}${edge.slice(1)} drawer`}
        icon={UsersThreeIcon}
      >
        <ToggleRow label="Allow dismissal" value={allowClose} onToggle={setAllowClose} />
        <View style={styles.tile}>
          <Text variant="body" tone="secondary">
            {dragInstruction}
          </Text>
        </View>
        <View style={styles.tile}>
          <Text variant="body" tone="secondary">
            Release early to test spring-back.
          </Text>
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
  const styles = useStyles()
  const drawer = useOverlay()

  return (
    <ShowcaseCard
      name="EdgeDrawer: long scrolling content"
      controls={<OpenButton label="Open long content" onPress={() => drawer.open()} />}
    >
      <Text variant="hint" tone="dim" style={styles.previewHint}>
        Regular text scrolls first; a drag at the end moves the complete drawer out.
      </Text>
      <EdgeDrawer {...drawer.props} title="Gesture guide">
        <View style={styles.article}>
          <Text variant="title" weight="600" style={styles.articleLead}>
            Scroll this full article, then continue the same motion at the end.
          </Text>
          {LONG_CONTENT_ARTICLE.map((section) => (
            <View key={section.key} style={styles.articleSection}>
              <Text variant="heading" style={styles.articleTitle}>
                {section.title}
              </Text>
              <Text variant="label" tone="secondary" weight="500" style={styles.articleBody}>
                {section.body}
              </Text>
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
  const styles = useStyles()
  const drawer = useOverlay()
  const [page, setPage] = useState<'Long' | 'Short' | 'Empty'>('Long')
  const rows =
    page === 'Long' ? VIRTUALIZED_ROWS : VIRTUALIZED_ROWS.slice(0, page === 'Short' ? 3 : 0)

  return (
    <ShowcaseCard
      name={`EdgeDrawer: ${edge} resize and dismissal`}
      controls={
        <OpenButton
          label={`Open ${edge} controls`}
          onPress={() => {
            setPage('Long')
            drawer.open()
          }}
        />
      }
    >
      <Text variant="hint" tone="dim" style={styles.previewHint}>
        Swap long, short, and empty pages while open. Scroll the list, pull a little to spring back,
        or drag the grabber to close. The header and close button stay reachable.
      </Text>
      <EdgeDrawer
        {...drawer.props}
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
        stickyFooter={<Button label="Close controls" onPress={() => drawer.close()} />}
        virtualizedContent={{
          data: rows,
          empty: (
            <Text variant="body" tone="secondary">
              No rows on this page
            </Text>
          ),
          getItemLayout: (_data, index) => ({ index, length: 72, offset: index * 80 }),
          keyExtractor: (item) => (item as (typeof VIRTUALIZED_ROWS)[number]).id,
          renderItem: ({ item }) => <VirtualizedRow item={item} />,
          separator: VirtualizedRowSeparator,
        }}
      />
    </ShowcaseCard>
  )
}

function VirtualizedRow({ item }: { item: unknown }) {
  const styles = useStyles()
  return (
    <View style={[styles.tile, { height: 72 }]}>
      <Text variant="body" tone="secondary">
        {(item as (typeof VIRTUALIZED_ROWS)[number]).label}
      </Text>
    </View>
  )
}

export function EdgeDrawerVirtualizedShowcase() {
  const styles = useStyles()
  const drawer = useOverlay()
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
          <OpenButton label="Open at row 80" onPress={() => drawer.open()} />
        </>
      }
    >
      <Text variant="hint" tone="dim" style={styles.previewHint}>
        Opens at row 80 outside the initial render window. Tabs stay mounted while content swaps.
        Header, grabber, and footer stay on screen; drag the grabber toward the edge to close. The
        star tab holds 5 rows: switching to it and back must leave the drawer fully opaque.
      </Text>
      <EdgeDrawer
        {...drawer.props}
        title="Virtualized rows"
        header={customHeader ? <HistoryTabs tab={tab} onSelectTab={setTab} /> : undefined}
        contentPageKey={tab}
        stickyFooter={
          footer ? (
            <Button label="Footer action" variant="secondary" onPress={() => drawer.close()} />
          ) : undefined
        }
        virtualizedContent={{
          data: tab === 'history' ? VIRTUALIZED_ROWS : VIRTUALIZED_ROWS.slice(0, 5),
          initialFocus: { offset: focusedIndex * 80, height: 72 },
          getItemLayout: (_data, index) => ({ index, length: 72, offset: index * 80 }),
          keyExtractor: (item) => (item as (typeof VIRTUALIZED_ROWS)[number]).id,
          renderItem: ({ item }) => <VirtualizedRow item={item} />,
          separator: VirtualizedRowSeparator,
        }}
      />
    </ShowcaseCard>
  )
}

function VirtualizedRowSeparator() {
  const styles = useStyles()
  return <View style={styles.virtualizedSeparator} />
}

const LATE_ROWS = VIRTUALIZED_ROWS.slice(0, 3)
const LATE_ROW_INTERVAL_MS = 120

export function EdgeDrawerLateRowsShowcase() {
  const styles = useStyles()
  const drawer = useOverlay()
  const [tab, setTab] = useState<'history' | 'favorites'>('history')
  const [loaded, setLoaded] = useState(0)

  useEffect(() => {
    if (!drawer.visible) return
    setLoaded(0)
    const timers = LATE_ROWS.map((_, index) =>
      setTimeout(() => setLoaded(index + 1), LATE_ROW_INTERVAL_MS * (index + 1)),
    )
    return () => timers.forEach(clearTimeout)
  }, [drawer.visible])

  return (
    <ShowcaseCard
      name="EdgeDrawer: late rows"
      controls={<OpenButton label="Open short list" onPress={() => drawer.open()} />}
    >
      <Text variant="hint" tone="dim" style={styles.previewHint}>
        Three rows arrive one by one after opening; the star tab is empty. The drawer must open
        fully opaque and stay so after switching tabs.
      </Text>
      <EdgeDrawer
        {...drawer.props}
        header={<HistoryTabs tab={tab} onSelectTab={setTab} />}
        testID="edge-drawer-late-rows"
        contentPageKey={tab}
        virtualizedContent={{
          data: tab === 'history' ? LATE_ROWS.slice(0, loaded) : [],
          getItemLayout: (_data, index) => ({ index, length: 72, offset: index * 80 }),
          keyExtractor: (item) => (item as (typeof VIRTUALIZED_ROWS)[number]).id,
          renderItem: ({ item }) => <VirtualizedRow item={item} />,
          separator: VirtualizedRowSeparator,
        }}
      />
    </ShowcaseCard>
  )
}

export function EdgeDrawerGrowingContentShowcase() {
  const styles = useStyles()
  const drawer = useOverlay()
  const [expanded, setExpanded] = useState(false)

  useEffect(() => {
    if (!drawer.visible) return
    const timer = setTimeout(() => setExpanded(true), 300)
    return () => clearTimeout(timer)
  }, [drawer.visible])

  return (
    <ShowcaseCard
      name="EdgeDrawer: growing content"
      controls={
        <View testID="edge-drawer-focus-open" style={styles.trigger}>
          <OpenButton
            label="Open focused content"
            onPress={() => {
              setExpanded(false)
              drawer.open()
            }}
          />
        </View>
      }
    >
      <Text variant="hint" tone="dim" style={styles.previewHint}>
        A long bottom drawer keeps row 1 inside the visible area while rows arrive below it.
        Automatic close remains committed if another gesture reaches the drawer while it is moving.
      </Text>
      <EdgeDrawer
        {...drawer.props}
        edge="bottom"
        title={expanded ? 'Focused list expanded' : 'Focused list'}
      >
        <Button
          label="Close automatically"
          variant="secondary"
          size="sm"
          onPress={() => drawer.close()}
        />
        <View style={styles.focusList}>
          {Array.from({ length: expanded ? 24 : 12 }, (_, index) => {
            const focused = index === 0
            return (
              <View key={index} style={[styles.tile, focused && styles.focusedTile]}>
                <Text
                  testID={focused ? 'edge-drawer-focused-row' : undefined}
                  variant="body"
                  tone="secondary"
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

export function OverlayHandoffShowcase() {
  const styles = useStyles()
  const drawer = useOverlay()
  const card = useOverlay<string>()

  return (
    <ShowcaseCard
      name="Overlay handoff"
      controls={<OpenButton label="Open first overlay" onPress={() => drawer.open()} />}
    >
      <Text variant="hint" tone="dim" style={styles.previewHint}>
        A row closes the drawer and opens a card. The card starts only after the drawer is gone.
      </Text>
      <EdgeDrawer {...drawer.props} title="First overlay" icon={UsersThreeIcon}>
        {['Row A', 'Row B'].map((row) => (
          <Button
            key={row}
            label={`Open card for ${row}`}
            variant="secondary"
            onPress={() => drawer.closeThen(() => card.open(row))}
          />
        ))}
      </EdgeDrawer>
      <InfoModal
        {...card.props}
        title="Second overlay"
        message={`Opened from ${card.value ?? ''}. The text stays in place while the card fades out.`}
      />
    </ShowcaseCard>
  )
}

const useStyles = createThemedStyles((t) => ({
  article: { gap: 28, paddingHorizontal: 10, paddingBottom: 24 },
  articleBody: { lineHeight: 24 },
  articleLead: { lineHeight: 27 },
  articleSection: { gap: 8 },
  articleTitle: { lineHeight: 22 },
  focusList: { gap: 8 },
  pageControls: { flexDirection: 'row', gap: 8, justifyContent: 'center' },
  focusedTile: { borderColor: t.palette.sky.color },
  previewHint: { fontStyle: 'italic' },
  tile: {
    backgroundColor: t.neutral.surfaceDeep,
    borderColor: t.neutral.border,
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
  },
  trigger: { alignSelf: 'flex-start' },
  virtualizedSeparator: { height: 8 },
}))
