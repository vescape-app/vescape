import { GaugeIcon, TrashIcon, WifiHighIcon } from 'phosphor-react-native'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/base/Button'
import { Card } from '@/components/base/Card'
import { IconTile } from '@/components/base/IconTile'
import { ListRow } from '@/components/base/ListRow'
import { Page } from '@/components/base/Page'
import { Text } from '@/components/base/Text'
import { Touchable, type TouchableFeedback } from '@/components/base/Touchable'
import { SurfaceProvider } from '@/components/controls/surface'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow, ToggleRow } from '@/components/dev/ShowcaseControls'
import { theme } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'

const FEEDBACK: TouchableFeedback[] = ['opacity', 'row', 'control', 'none']

export function TouchableShowcase() {
  const styles = useStyles()
  const [selected, setSelected] = useState(false)
  const [disabled, setDisabled] = useState(false)
  const [busy, setBusy] = useState(false)

  return (
    <ShowcaseCard
      name="Touchable"
      controls={
        <>
          <ToggleRow label="disabled" value={disabled} onToggle={setDisabled} />
          <ToggleRow label="busy" value={busy} onToggle={setBusy} />
        </>
      }
    >
      <View style={styles.stack}>
        {FEEDBACK.map((feedback) => (
          <Touchable
            key={feedback}
            feedback={feedback}
            selected={selected}
            disabled={disabled}
            busy={busy}
            style={styles.touchable}
            onPress={() => setSelected((value) => !value)}
          >
            <Text variant="label">{feedback}</Text>
          </Touchable>
        ))}
        <SurfaceProvider surface="control">
          <Touchable feedback="row" style={[styles.touchable, styles.control]}>
            <Text variant="label">row on a control surface</Text>
          </Touchable>
        </SurfaceProvider>
      </View>
    </ShowcaseCard>
  )
}

export function ListRowShowcase() {
  const styles = useStyles()
  const [compact, setCompact] = useState(false)
  const [selected, setSelected] = useState(false)
  const [disabled, setDisabled] = useState(false)
  const [switched, setSwitched] = useState(true)
  const [choice, setChoice] = useState('a')
  const density = compact ? 'compact' : 'regular'

  return (
    <ShowcaseCard
      name="ListRow"
      controls={
        <>
          <ToggleRow label="compact" value={compact} onToggle={setCompact} />
          <ToggleRow label="selected" value={selected} onToggle={setSelected} />
          <ToggleRow label="disabled" value={disabled} onToggle={setDisabled} />
        </>
      }
    >
      <Card divided>
        <ListRow
          density={density}
          icon={WifiHighIcon}
          iconColor={theme.palette.teal.color}
          label="Switch row"
          hint="The row owns the tap, the role and the state"
          control="switch"
          checked={switched}
          disabled={disabled}
          onPress={() => setSwitched((value) => !value)}
        />
        {['a', 'b'].map((option) => (
          <ListRow
            key={option}
            density={density}
            label={`Radio row ${option.toUpperCase()}`}
            control="radio"
            checked={choice === option}
            disabled={disabled}
            onPress={() => setChoice(option)}
          />
        ))}
        <ListRow
          density={density}
          icon={GaugeIcon}
          iconColor={theme.palette.sky.color}
          label="Pressable row"
          hint="Shows a chevron on its own"
          selected={selected}
          disabled={disabled}
          onPress={() => setSelected((value) => !value)}
        />
        <ListRow
          density={density}
          leading={
            <IconTile
              icon={WifiHighIcon}
              color={theme.palette.teal.color}
              outline={theme.palette.teal.border}
            />
          }
          label="Custom leading, badge and meta"
          badge={
            <Text variant="micro" tone="caution">
              OFF
            </Text>
          }
          meta={
            <Text variant="caption" tone="sky">
              Connected
            </Text>
          }
          right={<Text variant="detail">12 V</Text>}
        />
        <ListRow
          density={density}
          icon={TrashIcon}
          label="Destructive row"
          destructive
          chevron={false}
          onPress={() => {}}
        />
      </Card>
      <SurfaceProvider surface="control">
        <View style={styles.controlRow}>
          <ListRow
            icon={GaugeIcon}
            label="On a control surface"
            hint="Tile, icon and chevron follow it"
            onPress={() => {}}
          />
        </View>
      </SurfaceProvider>
    </ShowcaseCard>
  )
}

export function CardShowcase() {
  const [raised, setRaised] = useState(false)

  return (
    <ShowcaseCard
      name="Card"
      controls={<ToggleRow label="raised" value={raised} onToggle={setRaised} />}
    >
      <View style={layout.stack}>
        <Card raised={raised} padding="md">
          <Text variant="detail">Padded card</Text>
        </Card>
        <Card raised={raised} divided>
          <ListRow label="Divided card" />
          <ListRow label="Draws the hairlines" />
        </Card>
      </View>
    </ShowcaseCard>
  )
}

export function PageShowcase() {
  const [mode, setMode] = useState('footer')

  return (
    <ShowcaseCard
      name="Page"
      controls={
        <ChipRow
          label="layout"
          options={['footer', 'status', 'static']}
          selected={mode}
          onSelect={setMode}
        />
      }
    >
      <View style={layout.page}>
        {mode === 'static' ? (
          <Page scroll={false}>
            <View style={layout.static}>
              <Text variant="paragraph">The page owns its own list.</Text>
            </View>
          </Page>
        ) : (
          <Page
            nestedScrollEnabled
            footer={<Button label="Save" size="lg" onPress={() => {}} />}
            footerStatus={
              mode === 'status'
                ? { text: 'Saving', loading: true, color: theme.status.info.color }
                : undefined
            }
          >
            {Array.from({ length: 6 }, (_, index) => (
              <Card key={index} padding="md">
                <Text variant="detail">Content {index + 1}</Text>
              </Card>
            ))}
          </Page>
        )}
      </View>
    </ShowcaseCard>
  )
}

const layout = StyleSheet.create({
  stack: { gap: theme.space.md },
  page: { height: 360, overflow: 'hidden' },
  static: { flex: 1, justifyContent: 'center', alignItems: 'center' },
})

const useStyles = createThemedStyles((t) => ({
  stack: { gap: theme.space.sm },
  touchable: {
    padding: theme.space.md,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: t.neutral.border,
  },
  controlRow: {
    marginTop: theme.space.md,
    borderRadius: theme.radius.md,
    overflow: 'hidden',
    backgroundColor: t.control.background,
  },
  control: {
    backgroundColor: t.control.background,
    borderColor: t.control.border,
  },
}))
