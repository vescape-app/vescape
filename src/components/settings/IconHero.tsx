import { View, StyleSheet } from 'react-native'
import { IconTrio, type TrioIcons } from '@/components/base/IconTrio'
import { Text } from '@/components/base/Text'
import type { ReactNode } from 'react'

import { theme } from '@/constants/theme'

interface IconHeroProps {
  icons?: TrioIcons
  media?: ReactNode
  title?: string
  description?: string
  children?: ReactNode
}

export function IconHero({ icons, media, title, description, children }: IconHeroProps) {
  return (
    <View style={styles.container}>
      {media ?? (icons ? <IconTrio icons={icons} /> : null)}
      {title ? <Text style={styles.title}>{title}</Text> : null}
      {description ? <Text style={styles.description}>{description}</Text> : null}
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingTop: 8,
    paddingBottom: 32,
    gap: 12,
  },

  title: {
    color: theme.neutral.textPrimary,
    fontSize: 28,
    fontWeight: '700',
    textAlign: 'center',
  },
  description: {
    color: theme.neutral.textMuted,
    fontSize: 14,
    fontWeight: '500',
    textAlign: 'center',
    lineHeight: 20,
  },
})
