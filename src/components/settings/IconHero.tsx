import { View, StyleSheet } from 'react-native'
import { IconTrio, type TrioIcons } from '@/components/base/IconTrio'
import { Text } from '@/components/base/Text'
import type { ReactNode } from 'react'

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
      {title ? (
        <Text variant="hero" style={styles.centered}>
          {title}
        </Text>
      ) : null}
      {description ? (
        <Text variant="body" tone="muted" style={styles.description}>
          {description}
        </Text>
      ) : null}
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
  centered: { textAlign: 'center' },
  description: {
    textAlign: 'center',
    lineHeight: 20,
  },
})
