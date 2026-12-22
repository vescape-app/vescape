import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import {
  BookmarkSimpleIcon,
  DatabaseIcon,
  PathIcon,
  TrashIcon,
  type Icon,
} from 'phosphor-react-native'
import type { SyncDeleteScope } from 'vescape-core'

import { Button } from '@/components/base/Button'
import { Text } from '@/components/base/Text'
import { RadioIndicator } from '@/components/controls/RadioIndicator'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { theme } from '@/constants/theme'

interface ScopeOption {
  icon: Icon
  label: string
  hint: string
  consequence: string
  action: string
}

const SCOPES: Record<SyncDeleteScope, ScopeOption> = {
  rides: {
    icon: PathIcon,
    label: 'Rides and favorites',
    hint: 'Routes, recordings and favorites',
    consequence: 'Ride sync turns off first. Places, boards and settings keep syncing.',
    action: 'Delete rides from server',
  },
  places: {
    icon: BookmarkSimpleIcon,
    label: 'Places',
    hint: 'Home, Work and privacy zones',
    consequence: 'Places sync turns off first. Rides, boards and settings keep syncing.',
    action: 'Delete places from server',
  },
  all: {
    icon: DatabaseIcon,
    label: 'Everything',
    hint: 'Rides, places, boards and settings',
    consequence: 'Sync turns off first.',
    action: 'Delete everything from server',
  },
}

const SCOPE_ORDER: SyncDeleteScope[] = ['rides', 'places', 'all']

interface SyncDeleteFormProps {
  onDelete: (scope: SyncDeleteScope) => void
}

export function SyncDeleteForm({ onDelete }: SyncDeleteFormProps) {
  const [scope, setScope] = useState<SyncDeleteScope | null>(null)
  const chosen = scope ? SCOPES[scope] : null

  return (
    <View style={styles.form}>
      <SettingsCard>
        {SCOPE_ORDER.map((option) => (
          <SettingsRow
            key={option}
            testID={`sync-delete-${option}`}
            icon={SCOPES[option].icon}
            iconColor={theme.status.error.color}
            label={SCOPES[option].label}
            hint={SCOPES[option].hint}
            onPress={() => setScope(option)}
            right={<RadioIndicator selected={scope === option} accent={theme.status.error.color} />}
          />
        ))}
      </SettingsCard>
      <Text style={styles.note}>
        {chosen ? `${chosen.consequence} ` : ''}Data on this phone stays. Anything that’s only on
        the server is gone for good.
      </Text>
      <Button
        testID="sync-delete-confirm"
        label={chosen?.action ?? 'Choose what to delete'}
        icon={TrashIcon}
        variant="destructive"
        disabled={!scope}
        onPress={() => {
          if (scope) onDelete(scope)
        }}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  form: {
    gap: 16,
  },
  note: {
    color: theme.neutral.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
})
