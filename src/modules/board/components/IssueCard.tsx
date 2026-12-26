import type { ReactNode } from 'react'
import { View } from 'react-native'
import { ArrowCounterClockwiseIcon, EyeSlashIcon } from 'phosphor-react-native'

import { Card } from '@/components/base/Card'
import { IconButton } from '@/components/base/IconButton'
import { Text } from '@/components/base/Text'
import { theme, type ThemeColor } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'

interface IssueHue {
  text: ThemeColor
  bg: ThemeColor
  border: ThemeColor
}

interface IssueCardProps {
  title: string
  hue: IssueHue
  chips: { label: string; hue?: IssueHue }[]
  dismissed: boolean
  onSetDismissed: (dismissed: boolean) => void
  description: string | null
  timing: string
  children?: ReactNode
}

export function IssueCard({
  title,
  hue,
  chips,
  dismissed,
  onSetDismissed,
  description,
  timing,
  children,
}: IssueCardProps) {
  const styles = useStyles()
  return (
    <Card raised style={[styles.card, dismissed ? styles.dismissed : { borderColor: hue.border }]}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text variant="label" weight="800" numberOfLines={2}>
            {title}
          </Text>
          <View style={styles.chips}>
            {chips.map((chip) => (
              <View
                key={chip.label}
                style={[styles.chip, chip.hue && { backgroundColor: chip.hue.bg }]}
              >
                <Text
                  variant="caption"
                  weight="800"
                  tone="muted"
                  style={[styles.uppercase, chip.hue && { color: chip.hue.text }]}
                >
                  {chip.label}
                </Text>
              </View>
            ))}
          </View>
        </View>
        <IconButton
          icon={dismissed ? ArrowCounterClockwiseIcon : EyeSlashIcon}
          size="sm"
          onPress={() => onSetDismissed(!dismissed)}
          accessibilityLabel={`${dismissed ? 'Restore' : 'Dismiss'} ${title}`}
        />
      </View>
      {description != null ? (
        <Text variant="paragraph" tone="secondary">
          {description}
        </Text>
      ) : null}
      <Text variant="hint" tone="muted">
        {timing}
      </Text>
      {children}
    </Card>
  )
}

const useStyles = createThemedStyles((t) => ({
  card: { padding: 14, gap: 10 },
  dismissed: { opacity: 0.55 },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  headerText: { flex: 1, gap: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    borderRadius: theme.radius.sm,
    paddingHorizontal: 8,
    paddingVertical: 3,
    backgroundColor: t.neutral.surfaceDeep,
  },
  uppercase: { textTransform: 'uppercase', letterSpacing: 0.4 },
}))
