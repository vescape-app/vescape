import type { ReactNode } from 'react'
import { StyleSheet } from 'react-native'
import { Stack } from 'expo-router'

import { PageScrollView } from '@/components/base/PageScrollView'
import { IconHero } from '@/components/settings/IconHero'
import { theme } from '@/constants/theme'
import { showcaseSection, type ShowcaseSectionId } from '@/screens/showcase/showcaseCatalog'
import { SHOWCASE_ICONS } from '@/screens/showcase/showcaseIcons'

export function ShowcasePage({ id, children }: { id: ShowcaseSectionId; children: ReactNode }) {
  const { label, hint } = showcaseSection(id)
  return (
    <>
      <Stack.Screen options={{ title: label }} />
      <PageScrollView style={styles.container} contentContainerStyle={styles.content}>
        <IconHero icons={SHOWCASE_ICONS[id]} description={hint} />
        {children}
      </PageScrollView>
    </>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.neutral.bg },
  content: { padding: 12, gap: 12, paddingBottom: 40 },
})
