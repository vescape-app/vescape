import { StyleSheet, View } from 'react-native'
import { CheckCircleIcon, WarningCircleIcon, XCircleIcon } from 'phosphor-react-native'
import type { AccessoryCompatibility } from 'vescape-core'

import { Card } from '@/components/base/Card'
import { Text } from '@/components/base/Text'
import { compatibilityCopy } from '@/modules/accessories/lib/accessoryStatus'
import { theme } from '@/constants/theme'

const TONE = {
  success: { color: theme.status.success.color, icon: CheckCircleIcon },
  caution: { color: theme.status.caution.color, icon: WarningCircleIcon },
  error: { color: theme.status.error.color, icon: XCircleIcon },
} as const

export function AccessoryCompatibilityNotice({
  compatibility,
  supportedVersions,
}: {
  compatibility: AccessoryCompatibility
  supportedVersions?: number[]
}) {
  const copy = compatibilityCopy(compatibility)
  const { color, icon: ToneIcon } = TONE[copy.tone]
  const offered =
    compatibility === 'unsupported-version' && supportedVersions && supportedVersions.length > 0
      ? `It speaks version ${supportedVersions.join(', ')}.`
      : null

  return (
    <Card padding="md" style={[styles.card, { borderColor: theme.alpha(color, 0.4) }]}>
      <ToneIcon size={theme.iconSize.xl} color={color} weight="duotone" />
      <View style={styles.body}>
        <Text variant="detail" tone={copy.tone} weight="700">
          {copy.title}
        </Text>
        <Text variant="note" tone="secondary">
          {copy.detail}
          {offered ? ` ${offered}` : ''}
        </Text>
      </View>
    </Card>
  )
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', gap: theme.space.md },
  body: { flex: 1, gap: 2 },
})
