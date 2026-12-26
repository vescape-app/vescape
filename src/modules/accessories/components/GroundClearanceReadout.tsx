import { StyleSheet } from 'react-native'
import type { AccessoryReadingStatus } from 'vescape-core'

import { Card } from '@/components/base/Card'
import { Text } from '@/components/base/Text'
import { readingCopy } from '@/modules/accessories/lib/groundClearanceCopy'
import { theme } from '@/constants/theme'
import { DASH } from '@/helpers/format'

interface GroundClearanceReadoutProps {
  status: AccessoryReadingStatus | null
  valueCm: number | null
  measuring: boolean
  stalled?: boolean
}

export function GroundClearanceReadout({
  status,
  valueCm,
  measuring,
  stalled = false,
}: GroundClearanceReadoutProps) {
  const copy = measuring && status != null ? readingCopy(status, valueCm) : null
  const tone = copy
    ? copy.tone === 'success'
      ? 'sky'
      : 'caution'
    : measuring && stalled
      ? 'caution'
      : 'dim'
  const detail = !measuring
    ? 'Not measuring. The sensor runs while this screen is open, and while you are riding a board this accessory is calibrated for.'
    : copy
      ? copy.detail
      : stalled
        ? 'The sensor stopped sending measurements. It may have lost power or moved out of range.'
        : 'Waiting for the first measurement…'

  return (
    <Card raised style={styles.frame}>
      <Text
        mono
        weight="700"
        tone={tone}
        style={styles.value}
        testID={copy ? 'ground-clearance-value' : undefined}
      >
        {copy?.value ?? DASH}
      </Text>
      {detail ? (
        <Text variant="note" tone="secondary" style={styles.detail}>
          {detail}
        </Text>
      ) : null}
    </Card>
  )
}

const styles = StyleSheet.create({
  frame: {
    alignItems: 'center',
    gap: 6,
    paddingVertical: 22,
    paddingHorizontal: theme.space.lg,
  },
  value: {
    fontSize: 40,
    lineHeight: 46,
  },
  detail: { textAlign: 'center' },
})
