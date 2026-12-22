import { useMemo } from 'react'

import type { TiltAngleScale } from '@/modules/board/lib/tiltReadout'
import { useBoardConfigNumber } from '@/modules/board/store/boardConfigValuesStore'

export function useTiltAngleScale(): TiltAngleScale {
  const limitDeg = useBoardConfigNumber('inputtilt_angle_limit')
  const deadband = useBoardConfigNumber('inputtilt_deadband') ?? 0
  return useMemo(() => ({ limitDeg, deadband }), [limitDeg, deadband])
}
