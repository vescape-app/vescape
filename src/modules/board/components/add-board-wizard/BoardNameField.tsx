import { useRef, useState } from 'react'
import { TextInput } from 'react-native'

import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { font, theme } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'

export function BoardNameField({
  value,
  onChange,
}: {
  value: string
  onChange: (value: string) => void
}) {
  const styles = useStyles()
  const [nameFocused, setNameFocused] = useState(false)
  const [nameWidth, setNameWidth] = useState(0)
  const [lineWidth, setLineWidth] = useState(0)
  const nameInputRef = useRef<TextInput>(null)

  return (
    <Touchable
      feedback="none"
      accessible={false}
      style={styles.nameLine}
      onLayout={(event) => setLineWidth(event.nativeEvent.layout.width)}
      onPress={() => nameInputRef.current?.focus()}
    >
      <Text
        variant="hero"
        style={styles.nameMeasure}
        onLayout={(event) => setNameWidth(event.nativeEvent.layout.width)}
        pointerEvents="none"
      >
        {value || ' '}
      </Text>
      <TextInput
        allowFontScaling={false}
        ref={nameInputRef}
        value={value}
        onChangeText={onChange}
        onFocus={() => setNameFocused(true)}
        onBlur={() => setNameFocused(false)}
        selectionColor={theme.palette.cyan.color}
        returnKeyType="done"
        accessibilityLabel="Name your board"
        testID="add-board-name-input"
        style={[
          styles.nameInput,
          { width: Math.min(lineWidth || 32, Math.max(32, nameWidth + 24)) },
        ]}
      />
      {!value && !nameFocused ? (
        <Text variant="hero" tone="secondary" style={styles.namePlaceholder} pointerEvents="none">
          Name your board
        </Text>
      ) : null}
    </Touchable>
  )
}

const useStyles = createThemedStyles((t) => ({
  nameLine: {
    minHeight: 64,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: 1,
    borderBottomColor: t.neutral.border,
  },
  nameMeasure: { position: 'absolute', opacity: 0 },
  nameInput: {
    height: 58,
    color: t.neutral.textPrimary,
    fontFamily: font('700'),
    fontSize: 28,
    textAlign: 'center',
    paddingHorizontal: 0,
    paddingVertical: 8,
  },
  namePlaceholder: {
    position: 'absolute',
    left: 0,
    right: 0,
    textAlign: 'center',
  },
}))
