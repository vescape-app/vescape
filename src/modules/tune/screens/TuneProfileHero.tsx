import { CopyIcon, PencilSimpleIcon, TrashIcon } from 'phosphor-react-native'
import { StyleSheet, View } from 'react-native'

import {
  PillSelector,
  PillSelectorAdd,
  PillSelectorItem,
  PillSelectorMenuItem,
} from '@/components/controls/PillSelector'
import { BoardConfigRoute } from '@/modules/board/components/BoardConfigRoute'
import type { BoardConfigRouteView } from '@/modules/board/lib/boardConfigRouteView'
import {
  tuneProfileColorTheme,
  tuneProfileIconComponent,
} from '@/modules/tune/components/TuneProfileMetadataModal'
import type { useTuneModals } from '@/modules/tune/hooks/useTuneModals'
import type { useTuneScreenData } from '@/modules/tune/hooks/useTuneScreenData'

type TuneScreenData = ReturnType<typeof useTuneScreenData>

export function TuneProfileHero({
  route,
  profiles,
  activeProfile,
  modals,
  onSelectProfile,
}: {
  route: BoardConfigRouteView
  profiles: TuneScreenData['profiles']
  activeProfile: NonNullable<TuneScreenData['activeProfile']>
  modals: ReturnType<typeof useTuneModals>
  onSelectProfile: (profileId: string) => void
}) {
  return (
    <View style={styles.container}>
      <BoardConfigRoute view={route} />
      <PillSelector
        activeId={activeProfile.id}
        contained
        fitContent
        variant="lightTabs"
        style={styles.pills}
      >
        {profiles.map((profile) => (
          <PillSelectorItem
            key={profile.id}
            id={profile.id}
            label={profile.name}
            icon={tuneProfileIconComponent(profile.icon)}
            color={tuneProfileColorTheme(profile.color)}
            onPress={() => onSelectProfile(profile.id)}
          >
            <PillSelectorMenuItem
              icon={PencilSimpleIcon}
              label="Edit"
              onPress={() => modals.setMetadataModalProfile(profile)}
            />
            {modals.otherBoards.length > 0 ? (
              <PillSelectorMenuItem
                icon={CopyIcon}
                label="Copy to board"
                onPress={() => modals.setCopySourceProfile(profile)}
              />
            ) : null}
            {profiles.length > 1 ? (
              <PillSelectorMenuItem
                icon={TrashIcon}
                label="Delete"
                onPress={() => modals.setDeleteConfirmProfile(profile)}
                danger
                separator
              />
            ) : null}
          </PillSelectorItem>
        ))}
        <PillSelectorAdd onPress={() => modals.handleCreateProfile(activeProfile.id)} />
      </PillSelector>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    paddingBottom: 8,
    gap: 4,
  },
  pills: {
    alignSelf: 'center',
    maxWidth: '100%',
  },
})
