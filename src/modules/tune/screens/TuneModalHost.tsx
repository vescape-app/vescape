import { ConfirmModal } from '@/components/modals/ConfirmModal'
import { InfoModal } from '@/components/modals/InfoModal'
import { TextPromptModal } from '@/components/modals/TextPromptModal'
import { BoardPickerModal } from '@/modules/tune/components/BoardPickerModal'
import { FieldEditorPopover } from '@/modules/tune/components/FieldEditorPopover'
import { TuneProfileMetadataModal } from '@/modules/tune/components/TuneProfileMetadataModal'
import type { useTuneModals } from '@/modules/tune/hooks/useTuneModals'
import type { TuneProfileColorId, TuneProfileIconId } from '@/modules/tune/lib/profileMetadata'
import type { Overlay } from '@/components/overlays/useOverlay'
import { errorMessage } from '@/helpers/error'
import { useAsyncAction } from '@/hooks/useAsyncAction'

function useDialogAction<T>(overlay: Overlay<T>) {
  const { run, clearError, pending, error } = useAsyncAction()
  return {
    props: {
      visible: overlay.visible,
      loading: pending,
      error,
      onClosed: () => {
        clearError()
        overlay.props.onClosed()
      },
    },
    submit: async (task: () => Promise<unknown>, fallback: string) => {
      if (await run(task, (cause) => errorMessage(cause, fallback))) overlay.close()
    },
  }
}

export function TuneModalHost({ modals }: { modals: ReturnType<typeof useTuneModals> }) {
  const creation = useDialogAction(modals.createProfile)
  const edit = useDialogAction(modals.editProfile)
  const copying = useDialogAction(modals.copyPrompt)
  const deletion = useDialogAction(modals.deleteConfirm)
  const editedProfile = modals.editProfile.value
  const copy = modals.copyPrompt.value
  const deletedProfile = modals.deleteConfirm.value
  return (
    <>
      <InfoModal
        {...modals.infoModal.props}
        title={modals.infoModal.value?.title ?? ''}
        message={modals.infoModal.value?.message ?? ''}
      />

      <FieldEditorPopover
        target={modals.editor}
        onCancel={modals.closeEditor}
        onApply={modals.handleEditorApply}
      />

      <TuneProfileMetadataModal
        {...creation.props}
        onRequestClose={modals.createProfile.close}
        title="New Profile"
        confirmLabel="Create"
        initialValue={{
          name: '',
          icon: modals.defaultTuneIcon as TuneProfileIconId,
          color: modals.defaultTuneColor as TuneProfileColorId,
        }}
        onConfirm={({ name, icon, color }) => {
          void creation.submit(
            () =>
              modals.storeCreateProfile(name, icon, color, modals.createProfile.value ?? undefined),
            'Unable to create tune profile.',
          )
        }}
      />

      <TuneProfileMetadataModal
        {...edit.props}
        onRequestClose={modals.editProfile.close}
        title="Edit Profile"
        confirmLabel="Save"
        initialValue={{
          name: editedProfile?.name ?? '',
          icon: editedProfile?.icon as TuneProfileIconId | undefined,
          color: editedProfile?.color as TuneProfileColorId | undefined,
        }}
        onConfirm={({ name, icon, color }) => {
          if (editedProfile) {
            void edit.submit(
              () => modals.storeRenameProfile(editedProfile.id, name, icon, color),
              'Unable to rename tune profile.',
            )
          }
        }}
      />

      <BoardPickerModal
        {...modals.copyPicker.props}
        boards={modals.otherBoards}
        onSelect={(board) => {
          const profile = modals.copyPicker.value
          if (profile) modals.copyPicker.closeThen(() => modals.copyPrompt.open({ profile, board }))
        }}
      />

      <TextPromptModal
        {...copying.props}
        onRequestClose={modals.copyPrompt.close}
        title={`Copy to ${copy?.board.name ?? 'board'}`}
        placeholder="Profile name"
        initialValue={copy ? `${copy.profile.name} (copy)` : ''}
        confirmLabel="Copy"
        onConfirm={(name) => {
          if (copy) {
            void copying.submit(
              () => modals.storeCopyProfile(copy.profile.id, copy.board.id, name),
              'Unable to copy tune profile.',
            )
          }
        }}
      />

      <ConfirmModal
        {...deletion.props}
        title="Delete Profile"
        message={`Delete "${deletedProfile?.name}"? This cannot be undone.`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (deletedProfile) {
            void deletion.submit(
              () => modals.storeDeleteProfile(deletedProfile.id),
              'Unable to delete tune profile.',
            )
          }
        }}
        onCancel={modals.deleteConfirm.close}
      />
    </>
  )
}
