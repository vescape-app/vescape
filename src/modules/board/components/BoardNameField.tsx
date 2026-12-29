import { useState } from 'react'
import { TextInput, View } from 'react-native'
import { PencilSimpleIcon } from 'phosphor-react-native'

import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { theme, type ThemeColor } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'

interface BoardNameFieldProps {
  name: string
  saving?: boolean
  statusColor?: ThemeColor
  onSave: (name: string) => Promise<void> | void
}

export function BoardNameField({ name, saving = false, statusColor, onSave }: BoardNameFieldProps) {
  const styles = useStyles()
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
        style={styles.input}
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
    <Touchable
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
      <Text variant="hero" style={styles.title}>
        {name.trim() || 'Unnamed board'}
      </Text>
      <View style={styles.editIcon}>
        <PencilSimpleIcon size={18} color={theme.neutral.textPrimary} weight="duotone" />
      </View>
    </Touchable>
  )
}

const useStyles = createThemedStyles((t) => ({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    textAlign: 'center',
  },
  input: {
    alignSelf: 'stretch',
    color: t.neutral.textPrimary,
    fontFamily: theme.font('700'),
    fontSize: 28,
    textAlign: 'center',
    borderBottomWidth: 1,
    borderBottomColor: t.neutral.border,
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
}))
