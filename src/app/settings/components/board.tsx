import { BoardPillShowcase } from '@/screens/showcase/board/BoardPillShowcase'
import { BoardSelectorSheetShowcase } from '@/screens/showcase/board/BoardSelectorSheetShowcase'
import { GpsStatusPillShowcase } from '@/screens/showcase/board/GpsStatusPillShowcase'
import { OdometerCounterShowcase } from '@/screens/showcase/board/OdometerCounterShowcase'
import { ShowcasePage } from '@/screens/showcase/ShowcasePage'

export default function BoardComponentsPage() {
  return (
    <ShowcasePage id="board">
      <BoardPillShowcase />
      <BoardSelectorSheetShowcase />
      <OdometerCounterShowcase />
      <GpsStatusPillShowcase />
    </ShowcasePage>
  )
}
