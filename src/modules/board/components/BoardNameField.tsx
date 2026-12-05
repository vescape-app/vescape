import { useState } from 'react'
import { Pressable, StyleSheet, TextInput, View } from 'react-native'
import { PencilSimpleIcon } from 'phosphor-react-native'

import { Text } from '@/components/base/Text'
import { theme, type ThemeColor } from '@/constants/theme'

interface BoardNameFieldProps {
  name: string
  saving?: boolean
  statusColor?: ThemeColor
  onSave: (name: string) => Promise<void> | void
}

export function BoardNameField({ name, saving = false, statusColor, onSave }: BoardNameFieldProps) {
  const [draft, setDraft] = useState<string | null>(null)

  const commit = () => {
    const next = (draft ?? '').trim()
    setDraft(null)
    if (next && next !== name) void onSave(next)
  }

  if (draft !== null) {
    return (
      <TextInput
        allowFontScaling={false}
        style={[styles.title, styles.input]}
        value={draft}
        onChangeText={setDraft}
        onSubmitEditing={commit}
        onBlur={commit}
        autoFocus
        selectTextOnFocus
        returnKeyType="done"
        editable={!saving}
        placeholder="Board name"
        placeholderTextColor={theme.neutral.textDim}
        testID="edit-board-name-input"
        accessibilityLabel="Board name"
      />
    )
  }

  return (
    <Pressable
      style={styles.row}
      hitSlop={8}
      onPress={() => setDraft(name)}
      testID="edit-board-name-edit"
      accessibilityLabel="Edit board name"
    >
      {statusColor ? (
        <View style={styles.statusSlot}>
          <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
        </View>
      ) : null}
      <Text style={styles.title}>{name.trim() || 'Unnamed board'}</Text>
      <View style={styles.editIcon}>
        <PencilSimpleIcon size={18} color={theme.neutral.textPrimary} weight="duotone" />
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    color: theme.neutral.textPrimary,
    fontSize: 28,
    fontWeight: '700',
    textAlign: 'center',
  },
  input: {
    alignSelf: 'stretch',
    fontFamily: theme.font('700'),
    borderBottomWidth: 1,
    borderBottomColor: theme.neutral.border,
    paddingVertical: 4,
  },
  statusSlot: {
    width: 18,
    alignItems: 'center',
    justifyContent: 'center',
    transform: [{ translateY: 2 }],
  },
  statusDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
  },
  editIcon: { transform: [{ translateY: 3 }] },
})
