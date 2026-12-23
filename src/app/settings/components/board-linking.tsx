import { BoardLinkTimelineShowcase } from '@/screens/showcase/board/BoardLinkTimelineShowcase'
import { DeviceRowShowcase } from '@/screens/showcase/board/DeviceRowShowcase'
import { PairRadarShowcase } from '@/screens/showcase/board/PairRadarShowcase'
import { StepTimelineShowcase } from '@/screens/showcase/board/StepTimelineShowcase'
import { ShowcasePage } from '@/screens/showcase/ShowcasePage'

export default function BoardLinkingComponentsPage() {
  return (
    <ShowcasePage id="board-linking">
      <PairRadarShowcase />
      <BoardLinkTimelineShowcase />
      <StepTimelineShowcase />
      <DeviceRowShowcase />
    </ShowcasePage>
  )
}
