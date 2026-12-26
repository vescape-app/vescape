import { Touchable, type TouchableProps } from '@/components/base/Touchable'
import type { ThemeColor } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { useResolvedColor } from '@/hooks/useTheme'

interface SelectTileProps extends TouchableProps {
  selected: boolean
  accent: ThemeColor
}

export function SelectTile({ accent, style, ...props }: SelectTileProps) {
  const styles = useStyles()
  const borderColor = useResolvedColor(accent)
  return (
    <Touchable
      accessibilityRole="radio"
      feedback="row"
      style={[styles.tile, props.selected && { borderColor }, style]}
      {...props}
    />
  )
}

const useStyles = createThemedStyles((t) => ({
  tile: {
    borderWidth: 1,
    borderRadius: 12,
    borderColor: t.neutral.border,
    backgroundColor: t.neutral.surfaceDeep,
  },
}))
