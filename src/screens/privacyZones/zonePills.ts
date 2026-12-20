import { BriefcaseIcon, HouseIcon } from 'phosphor-react-native'
import type { Icon } from 'phosphor-react-native'

import type { Place } from '@/modules/map/store/placeStore'

export interface ZonePill {
  id: string
  name: string
  isBuiltIn: boolean
  isSaved: boolean
  enabled: boolean
  icon?: Icon
}

export interface PendingCustomZone {
  id: string
  name: string
}

export function buildZonePills(
  zones: Place[],
  pendingCustom?: PendingCustomZone | null,
): ZonePill[] {
  const homeZone = zones.find((z) => z.preset === 'home')
  const workZone = zones.find((z) => z.preset === 'work')

  const pills: ZonePill[] = [
    {
      id: 'home',
      name: 'Home',
      isBuiltIn: true,
      isSaved: !!homeZone,
      enabled: homeZone?.privacyZoneEnabled ?? false,
      icon: HouseIcon,
    },
    {
      id: 'work',
      name: 'Work',
      isBuiltIn: true,
      isSaved: !!workZone,
      enabled: workZone?.privacyZoneEnabled ?? false,
      icon: BriefcaseIcon,
    },
  ]

  for (const z of zones) {
    if (z.preset === 'custom') {
      pills.push({
        id: z.id,
        name: z.name,
        isBuiltIn: false,
        isSaved: true,
        enabled: z.privacyZoneEnabled,
      })
    }
  }

  if (pendingCustom && !zones.some((z) => z.id === pendingCustom.id)) {
    pills.push({
      id: pendingCustom.id,
      name: pendingCustom.name,
      isBuiltIn: false,
      isSaved: false,
      enabled: false,
    })
  }

  return pills
}
