import { useState } from 'react'
import { View } from 'react-native'
import {
  CaretRightIcon,
  MagnifyingGlassIcon,
  UsersIcon,
  UsersThreeIcon,
  XIcon,
} from 'phosphor-react-native'

import { Button } from '@/components/base/Button'
import { IconButton } from '@/components/base/IconButton'
import { Text } from '@/components/base/Text'
import { UnderlineTabs, type UnderlineTab } from '@/components/controls/UnderlineTabs'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow } from '@/components/dev/ShowcaseControls'
import { SearchInput } from '@/components/forms/SearchInput'
import { useResolvedSecondaryWidgetSurface } from '@/components/widgets/widgetSurface'
import { theme } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'

type Content = 'icons' | 'dot'
type Riders = 'nearby' | 'friends'
type Scope = 'today' | 'total'

const PADDING = 12

export function UnderlineTabsShowcase() {
  const styles = useStyles()
  const surface = useResolvedSecondaryWidgetSurface()
  const [content, setContent] = useState<Content>('icons')
  const [badges, setBadges] = useState<'on' | 'off'>('on')
  const [riders, setRiders] = useState<Riders>('nearby')
  const [scope, setScope] = useState<Scope>('today')
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')

  const riderTabs: UnderlineTab<Riders>[] = [
    {
      value: 'nearby',
      label: 'Nearby',
      icon: UsersThreeIcon,
      color: theme.palette.rideTogether.color,
      badge:
        badges === 'on' ? (
          <Text variant="micro" weight="800" style={styles.green}>
            3
          </Text>
        ) : null,
    },
    {
      value: 'friends',
      label: 'Friends',
      icon: UsersIcon,
      color: theme.palette.blue.color,
      badge:
        badges === 'on' ? (
          <>
            <Text variant="micro" weight="800" style={styles.blue}>
              1
            </Text>
            <View style={styles.requestDot} />
          </>
        ) : null,
    },
  ]
  const scopeTabs: UnderlineTab<Scope>[] = [
    { value: 'today', label: 'Today', dot: theme.palette.green.color },
    { value: 'total', label: 'All time' },
  ]

  return (
    <ShowcaseCard name="UnderlineTabs">
      <ChipRow
        label="Content"
        options={['icons', 'dot']}
        selected={content}
        onSelect={(next) => setContent(next as Content)}
      />
      <ChipRow
        label="Badges"
        options={['on', 'off']}
        selected={badges}
        onSelect={(next) => setBadges(next as 'on' | 'off')}
      />
      <View style={[surface, styles.preview]}>
        {content === 'icons' ? (
          <UnderlineTabs<Riders>
            bleed={PADDING}
            tabs={riderTabs}
            value={riders}
            onChange={setRiders}
            overlay={
              searchOpen ? (
                <SearchInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder="Find riders by nick"
                />
              ) : null
            }
            trailing={
              <IconButton
                size="sm"
                icon={searchOpen ? XIcon : MagnifyingGlassIcon}
                accessibilityLabel={searchOpen ? 'Close search' : 'Search'}
                onPress={() => setSearchOpen((open) => !open)}
              />
            }
          />
        ) : (
          <UnderlineTabs<Scope>
            bleed={PADDING}
            tabs={scopeTabs}
            value={scope}
            onChange={setScope}
            trailing={
              <Button
                label="Details"
                icon={CaretRightIcon}
                iconPosition="right"
                size="sm"
                variant="secondary"
                onPress={() => {}}
              />
            }
          />
        )}
        <Text variant="detail" tone="secondary" style={styles.body}>
          {content === 'icons'
            ? searchOpen
              ? 'Search covers the tabs'
              : `${riders === 'nearby' ? 'Nearby' : 'Friends'} page`
            : `${scope === 'today' ? 'Today' : 'All time'} page`}
        </Text>
      </View>
    </ShowcaseCard>
  )
}

const useStyles = createThemedStyles((t) => ({
  preview: { padding: PADDING, gap: 12 },
  body: { textAlign: 'center', paddingVertical: 12 },
  green: { color: t.palette.green.text },
  blue: { color: t.palette.blue.text },
  requestDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: t.palette.blue.color },
}))
