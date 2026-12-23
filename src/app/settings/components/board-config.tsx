import { BoardConfigChangeNoticeShowcase } from '@/screens/showcase/board/BoardConfigChangeNoticeShowcase'
import { BoardConfigEditorShowcase } from '@/screens/showcase/board/BoardConfigEditorShowcase'
import { BoardConfigPendingBarShowcase } from '@/screens/showcase/board/BoardConfigPendingBarShowcase'
import { BoardConfigRouteShowcase } from '@/screens/showcase/board/BoardConfigRouteShowcase'
import { BoardConfigSectionShowcase } from '@/screens/showcase/board/BoardConfigSectionShowcase'
import { ShowcasePage } from '@/screens/showcase/ShowcasePage'

export default function BoardConfigComponentsPage() {
  return (
    <ShowcasePage id="board-config">
      <BoardConfigRouteShowcase />
      <BoardConfigPendingBarShowcase />
      <BoardConfigEditorShowcase />
      <BoardConfigSectionShowcase />
      <BoardConfigChangeNoticeShowcase />
    </ShowcasePage>
  )
}
