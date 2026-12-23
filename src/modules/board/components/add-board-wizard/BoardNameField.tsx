import { useRef, useState } from 'react'
import { Pressable, StyleSheet, TextInput } from 'react-native'

import { Text } from '@/components/base/Text'
import { font, theme } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'

export function BoardNameField({
  value,
  onChange,
}: {
  value: string
  onChange: (value: string) => void
}) {
  const neutral = useResolvedNeutralColors()
  const [nameFocused, setNameFocused] = useState(false)
  const [nameWidth, setNameWidth] = useState(0)
  const [lineWidth, setLineWidth] = useState(0)
  const nameInputRef = useRef<TextInput>(null)

  return (
    <Pressable
      accessible={false}
      style={[styles.nameLine, { borderBottomColor: neutral.border }]}
      onLayout={(event) => setLineWidth(event.nativeEvent.layout.width)}
      onPress={() => nameInputRef.current?.focus()}
    >
      <Text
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
          {
            width: Math.min(lineWidth || 32, Math.max(32, nameWidth + 24)),
            color: neutral.textPrimary,
          },
        ]}
      />
      {!value && !nameFocused ? (
        <Text style={styles.namePlaceholder} pointerEvents="none">
          Name your board
        </Text>
      ) : null}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  nameLine: {
    minHeight: 64,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: 1,
  },
  nameMeasure: { position: 'absolute', opacity: 0, fontSize: 28, fontWeight: '700' },
  nameInput: {
    height: 58,
    color: theme.neutral.textPrimary,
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
    color: theme.neutral.textSecondary,
    fontSize: 28,
    fontWeight: '700',
  },
})
