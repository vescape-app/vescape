import { Page } from '@/components/base/Page'

import { IconHero } from '@/components/settings/IconHero'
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
    <Page>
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
    </Page>
  )
}
