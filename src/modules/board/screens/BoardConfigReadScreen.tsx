import { useMemo } from 'react'
import { useLocalSearchParams } from 'expo-router'

import { InlineError } from '@/components/base/InlineError'
import { Page } from '@/components/base/Page'
import { IconHero } from '@/components/settings/IconHero'
import { RawSection } from '@/components/settings/RawSection'
import {
  useBoardConfigFields,
  useBoardConfigValuesStore,
} from '@/modules/board/store/boardConfigValuesStore'
import { RAW_BOARD_CONFIG_ICONS } from '@/modules/board/constants/boardHeaderIcons'

export default function BoardConfigReadScreen() {
  const { boardId } = useLocalSearchParams<{ boardId: string }>()
  const values = useBoardConfigFields(boardId)
  const configError = useBoardConfigValuesStore((s) => s.error)

  const meta = useMemo(
    () =>
      values
        ? {
            boardId: values.boardId,
            refloatBaseVersion: values.refloatBaseVersion,
            freshness: values.freshness,
            capturedAt: new Date(values.capturedAtMs).toISOString(),
            fieldCount: Object.keys(values.values).length,
          }
        : null,
    [values],
  )

  return (
    <Page padding="lg" gap="sm">
      <IconHero
        icons={RAW_BOARD_CONFIG_ICONS}
        description="Details of the current or last saved Refloat configuration read for this board."
      />
      <InlineError message={configError} />

      <RawSection
        title="Config read"
        data={meta}
        exportName="board-config-meta"
        empty="No saved config. Connect this board to read it"
      />
    </Page>
  )
}
