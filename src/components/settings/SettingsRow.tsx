import { View } from 'react-native'

import { useFocusTarget } from '@/components/base/focusScroll'
import { ListRow, type ListRowProps } from '@/components/base/ListRow'
import { theme } from '@/constants/theme'
import { useResolvedColor } from '@/hooks/useTheme'

export interface SettingsRowProps extends Omit<ListRowProps, 'ref' | 'style'> {
  focusId?: string
}

export function SettingsRow({ focusId, ...row }: SettingsRowProps) {
  const { targetRef, onLayout, highlighted } = useFocusTarget(focusId)
  const highlight = useResolvedColor(theme.interaction.pressedBg)
  return (
    <View ref={targetRef} onLayout={onLayout} collapsable={false}>
      <ListRow {...row} style={highlighted && { backgroundColor: highlight }} />
    </View>
  )
}
