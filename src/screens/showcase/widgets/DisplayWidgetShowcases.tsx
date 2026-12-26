import { StyleSheet, View } from 'react-native'
import { useState } from 'react'

import { JoystickIcon } from 'phosphor-react-native'
import { ExpandingWidget } from '@/components/widgets/ExpandingWidget'
import {
  useWidgetFocusHost,
  WidgetFocusOverlay,
  WidgetFocusProvider,
} from '@/components/overlays/widgetFocus'
import { Placeholder } from '@/components/base/Placeholder'
import { DialWidget } from '@/modules/tune/components/DialWidget'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { theme } from '@/constants/theme'
import { Cell, Row, SizeLabel } from '@/screens/showcase/widgets/WidgetGrid'

export function ExpandingWidgetShowcase() {
  const focus = useWidgetFocusHost()
  return (
    <ShowcaseCard name="ExpandingWidget">
      <View ref={focus.rootRef} collapsable={false}>
        <WidgetFocusProvider host={focus}>
          <SizeLabel>tap to focus the body</SizeLabel>
          <ExpandingWidget
            icon={JoystickIcon}
            title="Tilt"
            description="Adjust board tilt from your phone in real time."
            accent={theme.palette.sky.color}
            body={ExpandingWidgetPreviewBody}
          />
        </WidgetFocusProvider>
        <WidgetFocusOverlay host={focus} />
      </View>
    </ShowcaseCard>
  )
}

function ExpandingWidgetPreviewBody() {
  return (
    <Placeholder
      icon={JoystickIcon}
      description="Expanded control content goes here."
      style={styles.collapsiblePreview}
    />
  )
}

export function DialWidgetShowcase() {
  const [full, setFull] = useState(80)
  const [half, setHalf] = useState(6)

  return (
    <ShowcaseCard name="DialWidget">
      <SizeLabel>full (1×4)</SizeLabel>
      <DialWidget
        label="Alert threshold"
        accent={theme.palette.orange.color}
        value={full}
        previousValue={65}
        min={0}
        max={100}
        step={1}
        unit="%"
        onValueChange={setFull}
      />
      <SizeLabel>half (1×2)</SizeLabel>
      <Row>
        <Cell>
          <DialWidget
            label="Gain"
            value={half}
            min={0}
            max={10}
            step={0.5}
            size="half"
            onValueChange={setHalf}
          />
        </Cell>
        <Cell />
      </Row>
      <SizeLabel>square (1×1)</SizeLabel>
      <Row>
        <Cell>
          <DialWidget
            label="Gain"
            value={half}
            min={0}
            max={10}
            step={0.5}
            unit="x"
            size="square"
            help="Tap the tile to scrub the value in a popover editor."
            onValueChange={setHalf}
          />
        </Cell>
        <Cell />
        <Cell />
        <Cell />
      </Row>
    </ShowcaseCard>
  )
}

const styles = StyleSheet.create({
  collapsiblePreview: { minHeight: 120 },
})
