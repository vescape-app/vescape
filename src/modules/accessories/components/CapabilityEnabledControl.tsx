import type { Icon } from 'phosphor-react-native'
import { setAccessoryCapabilityEnabled, type AccessoryCapability } from 'vescape-core'

import { InlineError } from '@/components/base/InlineError'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { Switch } from '@/components/controls/Switch'
import { capabilityPresentation } from '../constants/accessoryCapabilities'
import type { ThemeColor } from '@/constants/theme'
import { useAsyncAction } from '@/hooks/useAsyncAction'

export function CapabilityEnabledControl({
  accessoryId,
  capability,
  accent,
}: {
  accessoryId: string
  capability: AccessoryCapability
  accent?: ThemeColor
}) {
  const { run, pending, error } = useAsyncAction()
  const { title, icon } = capabilityPresentation(capability)
  return (
    <CapabilityEnabledSetting
      icon={icon}
      accent={accent}
      label={`Use ${title.toLowerCase()}`}
      enabled={capability.enabled !== false}
      pending={pending}
      disabled={!capability.supported}
      error={error}
      onChange={(enabled) =>
        void run(
          () => setAccessoryCapabilityEnabled(accessoryId, capability.id, enabled),
          'Could not save. Try again.',
        )
      }
    />
  )
}

export function CapabilityEnabledSetting({
  icon,
  accent,
  label,
  enabled,
  disabled,
  pending,
  error,
  onChange,
}: {
  icon: Icon
  accent?: ThemeColor
  label: string
  enabled: boolean
  disabled?: boolean
  pending?: boolean
  error?: string | null
  onChange: (enabled: boolean) => void
}) {
  return (
    <>
      <SettingsCard>
        <SettingsRow
          icon={icon}
          {...(accent ? { iconColor: accent } : {})}
          label={label}
          right={
            <Switch
              value={enabled}
              onValueChange={onChange}
              {...(disabled ? { disabled } : {})}
              {...(pending ? { pending } : {})}
              accessibilityLabel={label}
            />
          }
        />
      </SettingsCard>
      <InlineError message={error} />
    </>
  )
}
