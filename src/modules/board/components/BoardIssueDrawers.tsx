import { EngineIcon, WarningDiamondIcon } from 'phosphor-react-native'

import { BoardWarningsSheet } from '@/modules/board/components/BoardWarningsSheet'
import { VescFaultsSheet } from '@/modules/board/components/VescFaultsSheet'
import { EdgeDrawer } from '@/components/overlays/EdgeDrawer'
import type { Overlay } from '@/components/overlays/useOverlay'
import { severityStatus } from '@/modules/board/constants/boardWarnings'
import type { BoardIssues } from '@/modules/board/hooks/useBoardIssues'
import { theme } from '@/constants/theme'

interface BoardIssueDrawersProps {
  issues: BoardIssues
  activeBoardId: string | null
  warningsDrawer: Overlay
  faultsDrawer: Overlay
}

export function BoardIssueDrawers({
  issues,
  activeBoardId,
  warningsDrawer,
  faultsDrawer,
}: BoardIssueDrawersProps) {
  return (
    <>
      {issues.warningsEnabled && activeBoardId && (
        <EdgeDrawer
          {...warningsDrawer.props}
          title="Warnings"
          icon={EngineIcon}
          iconColor={severityStatus(issues.severity ?? 'warn').color}
        >
          <BoardWarningsSheet boardId={activeBoardId} warnings={issues.warnings} />
        </EdgeDrawer>
      )}
      {issues.faultsEnabled && activeBoardId && (
        <EdgeDrawer
          {...faultsDrawer.props}
          title="VESC faults"
          icon={WarningDiamondIcon}
          iconColor={theme.status.caution.color}
        >
          <VescFaultsSheet key={activeBoardId} boardId={activeBoardId} faults={issues.faults} />
        </EdgeDrawer>
      )}
    </>
  )
}
