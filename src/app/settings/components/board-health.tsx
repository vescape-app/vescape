import {
  BoardWarningRowShowcase,
  VescFaultCaptureSectionShowcase,
  VescFaultRowShowcase,
} from '@/screens/showcase/board/BoardFaultShowcases'
import { ShowcasePage } from '@/screens/showcase/ShowcasePage'

export default function BoardHealthComponentsPage() {
  return (
    <ShowcasePage id="board-health">
      <BoardWarningRowShowcase />
      <VescFaultRowShowcase />
      <VescFaultCaptureSectionShowcase />
    </ShowcasePage>
  )
}
