import { PlusIcon } from 'phosphor-react-native'
import type { ReactNode } from 'react'
import { ActivityIndicator, StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { Button } from '@/components/base/Button'
import { EmptyState } from '@/components/base/EmptyState'
import type { TrioIcons } from '@/components/base/IconTrio'
import { PageScrollView } from '@/components/base/PageScrollView'
import { FLOATING_ACTION_CLEARANCE, FloatingAction } from '@/components/controls/FloatingAction'
import { IconHero } from '@/components/settings/IconHero'
import { theme } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'

interface CollectionPageProps {
  icons: TrioIcons
  emptyTitle: string
  emptyDescription: string
  description: string
  addLabel: string
  addTestID: string
  onAdd: () => void
  empty: boolean
  loading?: boolean
  children: ReactNode
}

export function CollectionPage({
  icons,
  emptyTitle,
  emptyDescription,
  description,
  addLabel,
  addTestID,
  onAdd,
  empty,
  loading = false,
  children,
}: CollectionPageProps) {
  const neutral = useResolvedNeutralColors()
  const accent = theme.palette[icons[1].accent].color
  const filled = !loading && !empty

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: neutral.bg }]} edges={[]}>
      <PageScrollView contentContainerStyle={filled ? styles.content : styles.centered}>
        {loading ? (
          <ActivityIndicator color={accent} />
        ) : empty ? (
          <EmptyState
            icons={icons}
            title={emptyTitle}
            description={emptyDescription}
            action={{ label: addLabel, onPress: onAdd, testID: addTestID }}
          />
        ) : (
          <>
            <IconHero icons={icons} description={description} />
            {children}
          </>
        )}
      </PageScrollView>
      {filled ? (
        <FloatingAction>
          <Button
            label={addLabel}
            icon={PlusIcon}
            size="lg"
            accent={accent}
            onPress={onAdd}
            testID={addTestID}
          />
        </FloatingAction>
      ) : null}
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  centered: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 16,
  },
  content: {
    padding: 16,
    paddingBottom: FLOATING_ACTION_CLEARANCE,
  },
})
