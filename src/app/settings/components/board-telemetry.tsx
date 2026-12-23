import { BoardAttitudeIndicatorShowcase } from '@/screens/showcase/board/BoardAttitudeIndicatorShowcase'
import { FootpadIndicatorShowcase } from '@/screens/showcase/board/FootpadIndicatorShowcase'
import { ImuAttitudeDialShowcase } from '@/screens/showcase/board/ImuAttitudeDialShowcase'
import { LiveMetricCardShowcase } from '@/screens/showcase/board/LiveMetricCardShowcase'
import { RemoteTiltPadShowcase } from '@/screens/showcase/board/RemoteTiltPadShowcase'
import { RimTempArcShowcase } from '@/screens/showcase/board/RimTempArcShowcase'
import { ShowcasePage } from '@/screens/showcase/ShowcasePage'

export default function BoardTelemetryComponentsPage() {
  return (
    <ShowcasePage id="board-telemetry">
      <LiveMetricCardShowcase />
      <RimTempArcShowcase />
      <BoardAttitudeIndicatorShowcase />
      <ImuAttitudeDialShowcase />
      <FootpadIndicatorShowcase />
      <RemoteTiltPadShowcase />
    </ShowcasePage>
  )
}
