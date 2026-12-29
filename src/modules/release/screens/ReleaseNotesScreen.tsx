import { Page } from '@/components/base/Page'
import Constants from 'expo-constants'
import { NewspaperClippingIcon } from 'phosphor-react-native'
import { StyleSheet, View } from 'react-native'

import { Markdown } from '@/components/base/Markdown'
import { Placeholder } from '@/components/base/Placeholder'
import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import { bundledReleaseNotes } from '@/modules/release/generated/releaseNotes'
import { selectReleaseNotes } from '@/modules/release/lib/releaseNotes'

const installedVersion = Constants.expoConfig?.version

export function ReleaseNotesScreen() {
  const notes = selectReleaseNotes(bundledReleaseNotes, installedVersion)

  return (
    <Page padding="lg" contentContainerStyle={styles.content}>
      {notes.length === 0 ? (
        <Placeholder
          icon={NewspaperClippingIcon}
          title="No release notes yet"
          description="Future app updates will appear here."
        />
      ) : (
        notes.map((note) => (
          <View key={note.version} style={styles.release}>
            <Text variant="title" tone="sky">
              {note.version}
            </Text>
            <Markdown>{note.markdown}</Markdown>
          </View>
        ))
      )}
    </Page>
  )
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    gap: 28,
  },
  release: {
    gap: theme.space.sm,
  },
})
