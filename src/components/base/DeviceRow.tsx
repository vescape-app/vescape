import React from 'react'
import type { Icon } from 'phosphor-react-native'

import { IconTile } from '@/components/base/IconTile'
import { ListRow } from '@/components/base/ListRow'
import { SignalStrength } from '@/components/base/SignalStrength'
import type { ThemeColor } from '@/constants/theme'

interface Props {
  id: string
  icon: Icon
  accent?: ThemeColor
  name: string
  note?: string
  rssi: number
  onPress: () => void
}

export const DeviceRow = React.memo(function DeviceRow({
  id,
  icon,
  accent,
  name,
  note,
  rssi,
  onPress,
}: Props) {
  return (
    <ListRow
      leading={<IconTile icon={icon} color={accent} size="lg" />}
      label={name}
      hint={note}
      truncate
      meta={<SignalStrength rssi={rssi} />}
      onPress={onPress}
      testID={`device-row-${id}`}
      accessibilityLabel={note ? `${name}, ${note}` : name}
    />
  )
})
