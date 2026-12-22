import type { Icon } from 'phosphor-react-native'
import { StyleSheet, View } from 'react-native'

import type { AccentName } from '@/constants/theme'
import { useResolvedAccentColors, useResolvedNeutralColors } from '@/hooks/useTheme'

export interface TrioIcon {
  icon: Icon
  accent: AccentName
}

export type TrioIcons = readonly [left: TrioIcon, center: TrioIcon, right: TrioIcon]

export function IconTrio({ icons: [left, center, right] }: { icons: TrioIcons }) {
  const neutral = useResolvedNeutralColors()
  const accents = useResolvedAccentColors()
  const CenterIcon = center.icon
  const centerColor = accents[center.accent].color

  const side = ({ icon: SideIcon, accent }: TrioIcon) => (
    <View
      style={[styles.side, { backgroundColor: neutral.surfaceDeep, borderColor: neutral.border }]}
    >
      <SideIcon size={26} color={accents[accent].color} weight="duotone" />
    </View>
  )

  return (
    <View
      style={styles.row}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {side(left)}
      <View style={[styles.center, { backgroundColor: neutral.bg, borderColor: centerColor }]}>
        <CenterIcon size={44} color={centerColor} weight="duotone" />
      </View>
      {side(right)}
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  side: {
    width: 60,
    height: 60,
    borderRadius: 30,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: {
    width: 96,
    height: 96,
    borderRadius: 48,
    borderWidth: StyleSheet.hairlineWidth,
    marginHorizontal: -10,
    zIndex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
