import { PageScrollView } from '@/components/base/PageScrollView'
import { StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { IconHero } from '@/components/settings/IconHero'
import { theme } from '@/constants/theme'
import {
  AppBlockScreenShowcase,
  ConfirmModalShowcase,
  FadeCardModalShowcase,
  InfoModalShowcase,
  VersionNoticeModalShowcase,
} from '@/screens/showcase/modals/ModalShowcases'
import {
  CommunityMessageModalShowcase,
  TextPromptModalClearableShowcase,
  TextPromptModalShowcase,
} from '@/screens/showcase/modals/PromptShowcases'
import { SHOWCASE_ICONS } from '@/screens/showcase/showcaseIcons'

export default function ModalsPage() {
  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icons={SHOWCASE_ICONS.modals}
          description="FadeCardModal, ConfirmModal, InfoModal, VersionNoticeModal, CommunityMessageModal, AppBlockScreen, TextPromptModal."
        />
        <FadeCardModalShowcase />
        <ConfirmModalShowcase />
        <InfoModalShowcase />
        <VersionNoticeModalShowcase />
        <CommunityMessageModalShowcase />
        <AppBlockScreenShowcase />
        <TextPromptModalShowcase />
        <TextPromptModalClearableShowcase />
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.neutral.bg },
  content: { padding: 12, gap: 12, paddingBottom: 40 },
})
