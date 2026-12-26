import { PlusIcon } from 'phosphor-react-native'
import type { ReactNode } from 'react'
import { ActivityIndicator } from 'react-native'

import { Button } from '@/components/base/Button'
import { EmptyState } from '@/components/base/EmptyState'
import type { TrioIcons } from '@/components/base/IconTrio'
import { Page } from '@/components/base/Page'
import { IconHero } from '@/components/settings/IconHero'
import { theme } from '@/constants/theme'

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
  const accent = theme.palette[icons[1].accent].color
  const filled = !loading && !empty

  return (
    <Page
      centered={!filled}
      padding="lg"
      footer={
        filled ? (
          <Button
            label={addLabel}
            icon={PlusIcon}
            size="lg"
            accent={accent}
            onPress={onAdd}
            testID={addTestID}
          />
        ) : null
      }
    >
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
    </Page>
  )
}
