import { useRef, type RefObject } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { CaretRightIcon } from 'phosphor-react-native'

import { Readout, type ReadoutValue } from '@/components/base/Readout'
import { useWidgetFocus } from '@/components/overlays/widgetFocus'
import { WidgetHeader, type WidgetHeaderProps } from '@/components/widgets/widgetHeader'
import { useResolvedSecondaryWidgetSurface } from '@/components/widgets/widgetSurface'
import { theme } from '@/constants/theme'

interface ExpandingWidgetProps extends WidgetHeaderProps {
  body: React.ComponentType
  headerAccessory?: React.ComponentType
  surface?: boolean
  focusAnchor?: RefObject<View | null>
  readout?: ReadoutValue | null
}

export function ExpandingWidget({
  body,
  headerAccessory,
  surface = true,
  focusAnchor,
  readout,
  ...header
}: ExpandingWidgetProps) {
  const surfaceStyle = useResolvedSecondaryWidgetSurface()
  const rowRef = useRef<View>(null)
  const focus = useWidgetFocus()

  return (
    <View ref={rowRef} collapsable={false} style={surface && [surfaceStyle, styles.widget]}>
      <Pressable
        onPress={() => focus.open(focusAnchor ?? rowRef, header, body, headerAccessory)}
        style={({ pressed }) => [styles.header, pressed && styles.headerPressed]}
        accessibilityRole="button"
        accessibilityLabel={header.title}
        accessibilityValue={
          readout
            ? { text: readout.caption ? `${readout.value}, ${readout.caption}` : readout.value }
            : undefined
        }
      >
        <WidgetHeader {...header} />
        <View style={styles.trailing}>
          {readout ? (
            <Readout
              {...readout}
              color={header.accent ?? theme.neutral.textPrimary}
              align="right"
            />
          ) : null}
          <CaretRightIcon size={16} color={theme.neutral.textMuted} weight="bold" />
        </View>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  widget: {
    padding: 14,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 46,
    gap: 12,
  },
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headerPressed: {
    opacity: 0.7,
  },
})
