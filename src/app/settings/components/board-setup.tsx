import {
  BatteryPickerSheetShowcase,
  ModelStepShowcase,
  RailPickerShowcase,
} from '@/screens/showcase/board/BoardSetupShowcases'
import { ShowcasePage } from '@/screens/showcase/ShowcasePage'

export default function BoardSetupComponentsPage() {
  return (
    <ShowcasePage id="board-setup">
      <ModelStepShowcase />
      <BatteryPickerSheetShowcase />
      <RailPickerShowcase />
    </ShowcasePage>
  )
}
