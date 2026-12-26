import { StyleSheet, View } from 'react-native'
import { XIcon, type Icon } from 'phosphor-react-native'

import { Button } from '@/components/base/Button'
import { Card } from '@/components/base/Card'
import { IconButton } from '@/components/base/IconButton'
import { InlineError } from '@/components/base/InlineError'
import { Text } from '@/components/base/Text'
import { theme, type ThemeColor } from '@/constants/theme'
import { useResolvedColor } from '@/hooks/useTheme'

export interface ActionCardAction {
  label: string
  onPress: () => void
  loading?: boolean
  testID?: string
}

interface ActionCardProps {
  icon: Icon
  accent: ThemeColor
  title: string
  message: string
  action?: ActionCardAction
  note?: string
  error?: string | null
  onDismiss?: () => void
  dismissLabel?: string
  dismissTestID?: string
  testID?: string
}

export function ActionCard({
  icon: CardIcon,
  accent,
  title,
  message,
  action,
  note,
  error,
  onDismiss,
  dismissLabel = 'Dismiss',
  dismissTestID,
  testID,
}: ActionCardProps) {
  const color = useResolvedColor(accent)
  const busy = action?.loading === true
  return (
    <Card
      testID={testID}
      padding="lg"
      style={[styles.card, { borderColor: theme.alpha(color, 0.4) }]}
    >
      <View
        pointerEvents="none"
        style={[styles.wash, { backgroundColor: theme.alpha(color, 0.1) }]}
      />
      <View style={styles.header}>
        <View style={[styles.badge, { borderColor: theme.alpha(color, 0.4) }]}>
          <CardIcon size={22} color={color} weight="duotone" />
        </View>
        <View style={styles.copy}>
          <Text variant="heading">{title}</Text>
          <Text variant="paragraph" tone="secondary">
            {message}
          </Text>
        </View>
        {onDismiss ? (
          <IconButton
            icon={XIcon}
            variant="ghost"
            iconColor={theme.neutral.textMuted}
            disabled={busy}
            onPress={onDismiss}
            testID={dismissTestID}
            accessibilityLabel={dismissLabel}
            style={styles.dismiss}
          />
        ) : null}
      </View>
      {action ? (
        <Button
          label={action.label}
          accent={accent}
          loading={busy}
          disabled={busy}
          onPress={action.onPress}
          testID={action.testID}
        />
      ) : null}
      {error ? (
        <InlineError message={error} align="center" />
      ) : note ? (
        <Text variant="hint" tone="muted" style={styles.note}>
          {note}
        </Text>
      ) : null}
    </Card>
  )
}

const BADGE = 44

const styles = StyleSheet.create({
  card: {
    gap: 14,
    borderRadius: 18,
  },
  wash: {
    ...StyleSheet.absoluteFill,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 14,
  },
  badge: {
    width: BADGE,
    height: BADGE,
    borderRadius: BADGE / 2,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
    paddingTop: 2,
  },
  dismiss: {
    marginTop: -8,
    marginRight: -10,
  },
  note: {
    textAlign: 'center',
  },
})
