import { Fragment, useMemo, useState } from 'react'
import { StyleSheet } from 'react-native'
import { router, type Href } from 'expo-router'
import { CubeIcon, CursorClickIcon, SwatchesIcon } from 'phosphor-react-native'

import { Page } from '@/components/base/Page'
import { Text } from '@/components/base/Text'
import { SearchInput } from '@/components/forms/SearchInput'
import { IconHero } from '@/components/settings/IconHero'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme } from '@/constants/theme'
import {
  SHOWCASE_GROUPS,
  searchShowcase,
  type ShowcaseSectionId,
} from '@/screens/showcase/showcaseCatalog'
import type { TrioIcons } from '@/components/base/IconTrio'
import { SHOWCASE_ICONS } from '@/screens/showcase/showcaseIcons'

const COMPONENTS_ICONS: TrioIcons = [
  { icon: CubeIcon, accent: 'cyan' },
  { icon: SwatchesIcon, accent: 'purple' },
  { icon: CursorClickIcon, accent: 'pink' },
]

function sectionVisual(id: ShowcaseSectionId) {
  const { icon, accent } = SHOWCASE_ICONS[id][1]
  return { icon, color: theme.palette[accent].color }
}

export default function ComponentsIndex() {
  const [query, setQuery] = useState('')
  const searching = query.trim().length > 0
  const results = useMemo(() => (searching ? searchShowcase(query) : []), [query, searching])

  return (
    <Page padding="lg" gap="sm" keyboardShouldPersistTaps="handled">
      <IconHero
        icons={COMPONENTS_ICONS}
        description="Browse and preview all UI components with live controls."
      />
      <SearchInput
        value={query}
        onChangeText={setQuery}
        placeholder="Search components"
        accessibilityLabel="Search components"
        testID="components-search"
        style={styles.search}
      />
      {searching ? (
        results.length > 0 ? (
          <SettingsCard>
            {results.map((hit) => {
              const visual = sectionVisual(hit.section.id)
              return (
                <SettingsRow
                  key={hit.id}
                  icon={visual.icon}
                  iconColor={visual.color}
                  label={hit.label}
                  hint={hit.hint}
                  onPress={() =>
                    router.push(
                      hit.focus
                        ? ({
                            pathname: hit.route,
                            params: { focus: hit.focus },
                          } as Href)
                        : (hit.route as Href),
                    )
                  }
                />
              )
            })}
          </SettingsCard>
        ) : (
          <Text
            variant="body"
            tone="secondary"
            style={styles.noResults}
          >{`No components match “${query.trim()}”.`}</Text>
        )
      ) : (
        SHOWCASE_GROUPS.map((group) => (
          <Fragment key={group.title}>
            <SettingsSectionTitle>{group.title}</SettingsSectionTitle>
            <SettingsCard>
              {group.sections.map((section) => {
                const visual = sectionVisual(section.id)
                return (
                  <SettingsRow
                    key={section.id}
                    icon={visual.icon}
                    iconColor={visual.color}
                    label={section.label}
                    hint={section.hint}
                    onPress={() => router.push(section.route as Href)}
                  />
                )
              })}
            </SettingsCard>
          </Fragment>
        ))
      )}
    </Page>
  )
}

const styles = StyleSheet.create({
  search: {
    alignSelf: 'center',
    width: '70%',
    marginBottom: 8,
  },
  noResults: { textAlign: 'center', paddingVertical: 16 },
})
