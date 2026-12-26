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
import {
  useMotorConfigFields,
  useMotorConfigValuesStore,
} from '@/modules/board/store/motorConfigValuesStore'
import { RAW_BOARD_CONFIG_ICONS } from '@/modules/board/constants/boardHeaderIcons'

export default function RawBoardConfigScreen() {
  const { boardId } = useLocalSearchParams<{ boardId: string }>()
  const values = useBoardConfigFields(boardId)
  const configError = useBoardConfigValuesStore((s) => s.error)
  const motor = useMotorConfigFields(boardId)
  const motorError = useMotorConfigValuesStore((s) => s.error)

  const motorMeta = useMemo(
    () =>
      motor
        ? {
            boardId: motor.boardId,
            signature: motor.signature,
            firmware: motor.firmware,
            freshness: motor.freshness,
            capturedAt: new Date(motor.capturedAtMs).toISOString(),
            fieldCount: Object.keys(motor.values).length,
          }
        : null,
    [motor],
  )

  const motorValues = useMemo(() => {
    if (!motor) return null
    return Object.fromEntries(Object.entries(motor.values).sort(([a], [b]) => a.localeCompare(b)))
  }, [motor])

  return (
    <Page padding="lg" gap="sm">
      <IconHero
        icons={RAW_BOARD_CONFIG_ICONS}
        description="Raw decoded Refloat and VESC motor configuration, from the current session or its last saved read."
      />
      <InlineError message={configError} />
      <InlineError message={motorError} />

      <RawSection
        title="Refloat config"
        data={values ? values.values : null}
        exportName="refloat-config"
        empty="No saved config. Connect this board to read it"
      />

      <RawSection
        title="Motor config read"
        data={motorMeta}
        exportName="motor-config-meta"
        empty="No saved motor config. Connect this board to read it"
      />

      <RawSection
        title="Motor config (MCCONF)"
        data={motorValues}
        exportName="motor-config"
        empty="No saved motor config. Connect this board to read it"
      />
    </Page>
  )
}
