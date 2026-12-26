import { Image, type ImageLoadEventData } from 'expo-image'
import { Fragment, useMemo, useState } from 'react'
import { ScrollView, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native'

import { Text } from '@/components/base/Text'
import {
  parseMarkdown,
  splitInlineRuns,
  type MarkdownAlign,
  type MarkdownBlock,
  type MarkdownInline,
} from '@/components/base/markdownTree'
import { openExternalUrl } from '@/components/base/openExternalUrl'
import { createThemedStyles } from '@/hooks/createThemedStyles'

interface MarkdownProps {
  children: string
  style?: StyleProp<ViewStyle>
  align?: MarkdownAlign
  onLinkPress?: (href: string) => void
}

const PLACEHOLDER_RATIO = 16 / 9

const CELL_WIDTH = 120

const openLink = (href: string) => {
  openExternalUrl(href, 'markdown_link')
}

export function Markdown({ children, style, align, onLinkPress = openLink }: MarkdownProps) {
  const styles = useStyles()
  const blocks = useMemo(() => parseMarkdown(children), [children])

  return (
    <View style={[styles.root, style]}>
      {blocks.map((block, index) => (
        <Block key={index} block={block} align={align} onLinkPress={onLinkPress} />
      ))}
    </View>
  )
}

interface BlockProps {
  block: MarkdownBlock
  align?: MarkdownAlign
  onLinkPress: (href: string) => void
}

function Block({ block, align, onLinkPress }: BlockProps) {
  const styles = useStyles()
  switch (block.type) {
    case 'paragraph':
      return (
        <View style={styles.paragraphGroup}>
          {splitInlineRuns(block.children).map((run, index) =>
            run.kind === 'image' ? (
              <MarkdownImage key={`${run.src}:${index}`} src={run.src} alt={run.alt} />
            ) : (
              <Text
                key={index}
                variant="body"
                tone="secondary"
                style={[styles.paragraph, alignStyle(align ?? null)]}
              >
                <InlineNodes nodes={run.nodes} onLinkPress={onLinkPress} />
              </Text>
            ),
          )}
        </View>
      )

    case 'heading':
      return (
        <Text weight="700" style={[headingStyles[block.level], alignStyle(align ?? null)]}>
          <InlineNodes nodes={block.children} onLinkPress={onLinkPress} />
        </Text>
      )

    case 'list':
      return (
        <View style={styles.list}>
          {block.items.map((item, index) => (
            <View key={index} style={styles.listItem}>
              <Text variant="body" tone="muted" style={styles.listMarker}>
                {block.ordered ? `${block.start + index}.` : '•'}
              </Text>
              <View style={styles.listBody}>
                {item.map((child, childIndex) => (
                  <Block key={childIndex} block={child} align={align} onLinkPress={onLinkPress} />
                ))}
              </View>
            </View>
          ))}
        </View>
      )

    case 'quote':
      return (
        <View style={styles.quote}>
          {block.children.map((child, index) => (
            <Block key={index} block={child} align={align} onLinkPress={onLinkPress} />
          ))}
        </View>
      )

    case 'code':
      return (
        <View style={styles.codeBlock}>
          {block.language ? (
            <Text variant="micro" tone="muted" style={styles.codeLanguage}>
              {block.language}
            </Text>
          ) : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <Text variant="note" style={styles.codeBlockText}>
              {block.value}
            </Text>
          </ScrollView>
        </View>
      )

    case 'rule':
      return <View style={styles.rule} />

    case 'table':
      return <Table block={block} onLinkPress={onLinkPress} />
  }
}

function Table({
  block,
  onLinkPress,
}: {
  block: Extract<MarkdownBlock, { type: 'table' }>
  onLinkPress: (href: string) => void
}) {
  const styles = useStyles()
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      <View style={styles.table}>
        {block.header.length > 0 ? (
          <View style={[styles.tableRow, styles.tableHeaderRow]}>
            {block.header.map((cell, index) => (
              <View key={index} style={styles.tableCell}>
                <Text variant="hint" weight="700" style={alignStyle(block.align[index])}>
                  <InlineNodes nodes={cell} onLinkPress={onLinkPress} />
                </Text>
              </View>
            ))}
          </View>
        ) : null}
        {block.rows.map((row, rowIndex) => (
          <View key={rowIndex} style={styles.tableRow}>
            {row.map((cell, index) => (
              <View key={index} style={styles.tableCell}>
                <Text variant="detail" tone="secondary" style={alignStyle(block.align[index])}>
                  <InlineNodes nodes={cell} onLinkPress={onLinkPress} />
                </Text>
              </View>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  )
}

function MarkdownImage({ src, alt }: { src: string; alt: string }) {
  const styles = useStyles()
  const [ratio, setRatio] = useState<number | null>(null)
  const [failed, setFailed] = useState(false)

  if (failed)
    return (
      <Text variant="detail" tone="muted" style={styles.imageFallback}>
        {alt || 'Image unavailable'}
      </Text>
    )

  const onLoad = ({ source }: ImageLoadEventData) => {
    if (source.width > 0 && source.height > 0) setRatio(source.width / source.height)
  }

  return (
    <Image
      source={src}
      accessibilityLabel={alt || undefined}
      contentFit="contain"
      contentPosition="left center"
      style={[styles.image, { aspectRatio: ratio ?? PLACEHOLDER_RATIO }]}
      onLoad={onLoad}
      onError={() => setFailed(true)}
    />
  )
}

function InlineNodes({
  nodes,
  onLinkPress,
}: {
  nodes: MarkdownInline[]
  onLinkPress: (href: string) => void
}) {
  const styles = useStyles()
  return nodes.map((node, index) => {
    switch (node.type) {
      case 'text':
        return <Fragment key={index}>{node.value}</Fragment>
      case 'strong':
        return (
          <Text key={index} weight="700">
            <InlineNodes nodes={node.children} onLinkPress={onLinkPress} />
          </Text>
        )
      case 'em':
        return (
          <Text key={index} style={styles.em}>
            <InlineNodes nodes={node.children} onLinkPress={onLinkPress} />
          </Text>
        )
      case 'strike':
        return (
          <Text key={index} tone="muted" style={styles.strike}>
            <InlineNodes nodes={node.children} onLinkPress={onLinkPress} />
          </Text>
        )
      case 'code':
        return (
          <Text key={index} variant="detail" tone="cyan" style={styles.codeInline}>
            {node.value}
          </Text>
        )
      case 'link':
        return (
          <Text
            key={index}
            tone="sky"
            style={styles.link}
            accessibilityRole="link"
            onPress={() => onLinkPress(node.href)}
          >
            <InlineNodes nodes={node.children} onLinkPress={onLinkPress} />
          </Text>
        )
      case 'image':
        return <Fragment key={index}>{node.alt}</Fragment>
      case 'break':
        return <Fragment key={index}>{node.hard ? '\n' : ' '}</Fragment>
    }
  })
}

const alignStyle = (align: MarkdownAlign | null) => (align ? { textAlign: align } : null)

const headingStyles: Record<number, TextStyle> = {
  1: { fontSize: 20, lineHeight: 26 },
  2: { fontSize: 17, lineHeight: 23 },
  3: { fontSize: 15, lineHeight: 21 },
  4: { fontSize: 14, lineHeight: 20 },
  5: { fontSize: 13, lineHeight: 19 },
  6: { fontSize: 12, lineHeight: 18 },
}

const useStyles = createThemedStyles((t) => ({
  root: {
    gap: 12,
  },
  paragraphGroup: {
    gap: 8,
  },
  paragraph: { lineHeight: 21 },
  em: {
    fontStyle: 'italic',
  },
  strike: { textDecorationLine: 'line-through' },
  link: { textDecorationLine: 'underline' },
  codeInline: { fontFamily: 'monospace', backgroundColor: t.neutral.surfaceDeep },
  codeBlock: {
    backgroundColor: t.neutral.surfaceDeep,
    borderWidth: 1,
    borderColor: t.neutral.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 6,
  },
  codeLanguage: { fontFamily: 'monospace', textTransform: 'uppercase' },
  codeBlockText: { fontFamily: 'monospace' },
  list: {
    gap: 6,
  },
  listItem: {
    flexDirection: 'row',
    gap: 8,
  },
  listMarker: { minWidth: 18, textAlign: 'right', lineHeight: 21 },
  listBody: {
    flex: 1,
    gap: 6,
  },
  quote: {
    paddingLeft: 12,
    borderLeftWidth: 2,
    borderLeftColor: t.palette.sky.border,
    gap: 8,
  },
  rule: {
    height: 1,
    backgroundColor: t.neutral.border,
  },
  table: {
    borderWidth: 1,
    borderColor: t.neutral.border,
    borderRadius: 8,
    overflow: 'hidden',
  },
  tableRow: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: t.neutral.border,
  },
  tableHeaderRow: {
    borderTopWidth: 0,
    backgroundColor: t.neutral.surfaceDeep,
  },
  tableCell: {
    width: CELL_WIDTH,
    flexShrink: 0,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  image: {
    width: '100%',
    borderRadius: 8,
    backgroundColor: t.neutral.surfaceDeep,
  },
  imageFallback: { fontStyle: 'italic' },
}))
