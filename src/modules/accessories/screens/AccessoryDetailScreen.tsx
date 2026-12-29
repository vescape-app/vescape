import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { TrashIcon } from 'phosphor-react-native'

import { Page } from '@/components/base/Page'
import { Text } from '@/components/base/Text'
import { Button } from '@/components/base/Button'
import { Card } from '@/components/base/Card'
import { ConfirmModal } from '@/components/modals/ConfirmModal'
import { IconHero } from '@/components/settings/IconHero'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { AccessoryCapabilityRow } from '@/modules/accessories/components/AccessoryCapabilityRow'
import { AccessoryCompatibilityNotice } from '@/modules/accessories/components/AccessoryCompatibilityNotice'
import { accessoryStatusCopy, linkErrorCopy } from '@/modules/accessories/lib/accessoryStatus'
import { useAccessoryStore, useSavedAccessory } from '@/modules/accessories/store/accessoryStore'
import { fmtTimeAgo } from '@/helpers/format'
import { theme } from '@/constants/theme'
import { ACCESSORY_ICONS } from '@/modules/accessories/constants/accessoryIcon'
import { EmptyState } from '@/components/base/EmptyState'
import { useAsyncAction } from '@/hooks/useAsyncAction'

export function AccessoryDetailScreen({
  accessoryId,
  onForgotten,
  onConfigureCapability,
}: {
  accessoryId: string
  onForgotten?: () => void
  onConfigureCapability?: (capabilityId: string, type: string) => void
}) {
  const accessory = useSavedAccessory(accessoryId)
  const forget = useAccessoryStore((s) => s.forget)
  const { run, pending: forgetting, error, clearError } = useAsyncAction()
  const [confirming, setConfirming] = useState(false)

  const showConfirm = (visible: boolean) => {
    clearError()
    setConfirming(visible)
  }

  const onForget = async () => {
    const forgotten = await run(
      () => forget(accessoryId),
      'This accessory could not be removed. It is still saved and still connecting; try again.',
    )
    if (!forgotten) return
    setConfirming(false)
    onForgotten?.()
  }

  if (!accessory) {
    return (
      <Page scroll={false}>
        <EmptyState
          icons={ACCESSORY_ICONS}
          title="Accessory not found"
          description="This accessory is not saved on this phone. Add it again from the Board selector."
        />
      </Page>
    )
  }

  const status = accessoryStatusCopy(accessory.phase)

  return (
    <Page gap="sm">
      <IconHero icons={ACCESSORY_ICONS} title={accessory.name} />

      {accessory.compatibility ? (
        <AccessoryCompatibilityNotice
          compatibility={accessory.compatibility}
          supportedVersions={[]}
        />
      ) : null}

      {accessory.capabilitiesChanged ? (
        <Text variant="note" tone="caution" style={styles.warning}>
          This accessory now declares different limits than when it was added. Anything calibrated
          against the old ones needs checking before it drives the board again.
        </Text>
      ) : null}

      <SettingsSectionTitle>Connection</SettingsSectionTitle>
      <Card raised>
        <Fact label="Status" value={status.label} />
        {accessory.error ? (
          <Fact label="Last problem" value={linkErrorCopy(accessory.error)} />
        ) : null}
        <Fact
          label="Last connected"
          value={
            accessory.lastConnectedAt == null ? 'Not yet' : fmtTimeAgo(accessory.lastConnectedAt)
          }
        />
      </Card>

      <SettingsSectionTitle>Identity</SettingsSectionTitle>
      <Card raised>
        <Fact label="Accessory ID" value={accessory.accessoryId} mono />
        <Fact label="Firmware" value={accessory.firmwareVersion} />
        <Fact
          label="Protocol"
          value={
            accessory.protocolVersion == null
              ? 'No common version'
              : `v${accessory.protocolVersion}`
          }
        />
        <Fact label="Added" value={fmtTimeAgo(accessory.enrolledAt)} />
      </Card>

      <SettingsSectionTitle>Capabilities</SettingsSectionTitle>
      <Card raised>
        {accessory.capabilities.length === 0 ? (
          <Text variant="hint" tone="dim" style={styles.empty}>
            This accessory declared no capabilities.
          </Text>
        ) : (
          accessory.capabilities.map((capability) => (
            <AccessoryCapabilityRow
              key={capability.id}
              capability={capability}
              phase={accessory.phase}
              {...(capability.supported &&
              (capability.type === 'ground_clearance' || capability.type === 'brake_light')
                ? { onPress: () => onConfigureCapability?.(capability.id, capability.type) }
                : {})}
            />
          ))
        )}
      </Card>

      <View style={styles.forgetRow}>
        <Button
          label="Forget accessory"
          variant="secondary"
          size="sm"
          icon={TrashIcon}
          onPress={() => showConfirm(true)}
          testID="accessory-forget"
        />
      </View>
      <ConfirmModal
        visible={confirming}
        title="Forget accessory"
        message={`Vescape stops connecting to ${accessory.name} and removes everything saved about it from this phone, including calibration, behaviour and capability switches.`}
        confirmLabel="Forget"
        destructive
        loading={forgetting}
        error={error}
        onConfirm={onForget}
        onCancel={() => showConfirm(false)}
      />
    </Page>
  )
}

function Fact({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <View style={styles.fact}>
      <Text variant="hint" tone="muted" weight="600">
        {label}
      </Text>
      <Text
        variant={mono ? 'caption' : 'hint'}
        weight={mono ? '600' : undefined}
        mono={mono}
        tone="secondary"
        style={styles.factValue}
        numberOfLines={1}
      >
        {value}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  fact: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space.md,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  factValue: { flexShrink: 1 },
  warning: { paddingHorizontal: theme.space.xs },
  empty: { paddingHorizontal: 14, paddingVertical: theme.space.md },
  forgetRow: { alignItems: 'center', paddingTop: 40 },
})
