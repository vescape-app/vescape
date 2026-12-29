import type { ReactNode } from 'react'
import { Stack } from 'expo-router'

import { Page } from '@/components/base/Page'
import { IconHero } from '@/components/settings/IconHero'
import { showcaseSection, type ShowcaseSectionId } from '@/screens/showcase/showcaseCatalog'
import { SHOWCASE_ICONS } from '@/screens/showcase/showcaseIcons'

export function ShowcasePage({ id, children }: { id: ShowcaseSectionId; children: ReactNode }) {
  const { label, hint } = showcaseSection(id)
  return (
    <>
      <Stack.Screen options={{ title: label }} />
      <Page>
        <IconHero icons={SHOWCASE_ICONS[id]} description={hint} />
        {children}
      </Page>
    </>
  )
}
