import { InlineError } from '@/components/base/InlineError'
import { Card } from '@/components/base/Card'
import { IconTile } from '@/components/base/IconTile'
import { Page } from '@/components/base/Page'
import { useFocusTarget } from '@/components/base/focusScroll'
import { useState } from 'react'
import * as DocumentPicker from 'expo-document-picker'
import { Platform, StyleSheet, TextInput, View } from 'react-native'
import {
  ChatTextIcon,
  GaugeIcon,
  PencilSimpleIcon,
  PlusIcon,
  SpeakerHighIcon,
  SpeakerSimpleHighIcon,
  TrashSimpleIcon,
  VibrateIcon,
} from 'phosphor-react-native'
import {
  deleteMySound,
  importMySound,
  type MySoundsState,
  playPackSound,
  previewAlertSound,
  renameMySound,
  setSoundOverride,
} from 'vescape-core'

import type { TrioIcons } from '@/components/base/IconTrio'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { Button } from '@/components/base/Button'
import { IconButton } from '@/components/base/IconButton'
import { ConfirmModal } from '@/components/modals/ConfirmModal'
import { Select } from '@/components/forms/Select'
import { IconHero } from '@/components/settings/IconHero'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { RadioIndicator } from '@/components/controls/RadioIndicator'
import { SegmentedToggle } from '@/components/controls/SegmentedToggle'
import { theme } from '@/constants/theme'
import { SOUND_CUE_VISUALS } from '@/modules/settings/constants/soundCueVisuals'
import { SpeedScaledVolumeRow } from '@/modules/settings/components/SpeedScaledVolumeRow'
import {
  EFFECTS_PACKS,
  PACK_PREVIEW_ROWS,
  resolvedVoiceId,
  VOICE_LEVEL_INFO,
  SOUND_OVERRIDE_SLOTS,
  VOICE_LEVELS,
  VOICE_PACKS,
} from '@/modules/settings/lib/appSounds'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import { formatSlotAlertSound, mySoundRef } from '@/modules/alerts/lib/alertSoundString'
import { useMySounds } from '@/modules/alerts/hooks/useMySounds'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { useAsyncAction } from '@/hooks/useAsyncAction'
import { errorMessage } from '@/helpers/error'

function soundName(fileName: string | undefined): string {
  return (
    (fileName ?? '')
      .replace(/\.(wav|m4a|mp3)$/i, '')
      .trim()
      .slice(0, 60) || 'My sound'
  )
}

const previewMySound = (id: string) => previewAlertSound(formatSlotAlertSound(1, mySoundRef(id)))

const PACK_OPTION = ''

const SOUNDS_ICONS: TrioIcons = [
  { icon: GaugeIcon, accent: 'sky' },
  { icon: SpeakerHighIcon, accent: 'pink' },
  { icon: ChatTextIcon, accent: 'teal' },
]

export function SoundsSettingsScreen() {
  const styles = useStyles()
  const soundPack = useSettingsStore((state) => state.soundPack)
  const audioSource = useSettingsStore((state) => state.audioSource)
  const voice = useSettingsStore((state) => state.voice)
  const voiceLevel = useSettingsStore((state) => state.voiceLevel)
  const enabled = useSettingsStore((state) => state.connectionSoundsEnabled)
  const set = useSettingsStore((state) => state.set)
  const { state: library, setState: setLibrary, loadError } = useMySounds()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const libraryAction = useAsyncAction<string>()
  const overrideAction = useAsyncAction<string>()
  const busy = libraryAction.pending || overrideAction.pending
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const soundEffectsFocus = useFocusTarget('sound-effects')
  const mySoundsFocus = useFocusTarget('my-sounds')
  const run = (
    action: typeof libraryAction,
    key: string,
    write: () => Promise<MySoundsState | null>,
  ) =>
    void action.run(
      async () => {
        const next = await write()
        if (next) setLibrary(next)
      },
      (cause) => errorMessage(cause, 'Could not save sound'),
      key,
    )
  const addSound = () => {
    run(libraryAction, 'add', async () => {
      const result = await DocumentPicker.getDocumentAsync({
        type: [
          'audio/wav',
          'audio/x-wav',
          'audio/mp4',
          'audio/x-m4a',
          'audio/m4a',
          'audio/mpeg',
          'audio/mp3',
        ],
        copyToCacheDirectory: true,
      })
      if (result.canceled) return null
      const asset = result.assets[0]
      if (!asset?.uri) throw new Error('No audio file selected')
      return importMySound(asset.uri, soundName(asset.name))
    })
  }
  const commitName = (id: string, currentName: string) => {
    if (editingId !== id) return
    setEditingId(null)
    const trimmed = name.trim()
    if (!trimmed || trimmed === currentName) return
    run(libraryAction, `rename:${id}`, () => renameMySound(id, trimmed))
  }
  const overrideOptions = [
    { label: 'Pack', value: PACK_OPTION },
    ...library.sounds.map((sound) => ({ label: sound.name, value: sound.id })),
  ]

  return (
    <Page
      padding="lg"
      gap="sm"
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <IconHero
        icons={SOUNDS_ICONS}
        description="Hear what your board is doing without looking at the screen."
      />
      <SettingsSectionTitle>Playback</SettingsSectionTitle>
      <SettingsCard>
        <SettingsRow
          focusId="app-sounds"
          icon={VibrateIcon}
          iconColor={theme.settingsIcon.sounds}
          label="App sounds"
          control="switch"
          checked={enabled}
          onPress={() => void set('connectionSoundsEnabled', !enabled)}
        />
        {Platform.OS === 'android' && (
          <SettingsRow
            focusId="audio-output"
            icon={SpeakerSimpleHighIcon}
            iconColor={theme.palette.orange.color}
            label="Audio output"
            right={
              <Select
                options={[
                  { label: 'Alarm', value: 'alarm' },
                  { label: 'Media', value: 'media' },
                ]}
                value={audioSource}
                onChange={(source) => void set('audioSource', source)}
                style={styles.sourceSelect}
                testID="audio-output-select"
              />
            }
          >
            <Text variant="hint" tone="muted" style={styles.sourceDescription}>
              Alarm is recommended. Make sure alarm volume isn't muted. If it causes problems,
              choose Media, which uses media volume.
            </Text>
          </SettingsRow>
        )}
        <SpeedScaledVolumeRow />
      </SettingsCard>

      <View
        ref={soundEffectsFocus.targetRef}
        onLayout={soundEffectsFocus.onLayout}
        collapsable={false}
      >
        <SettingsSectionTitle>Sound effects</SettingsSectionTitle>
      </View>
      <Text variant="hint" tone="muted" style={styles.sectionNote}>
        Tap a sound to hear it.
      </Text>
      <View
        style={[styles.packList, !enabled && styles.disabledPacks]}
        pointerEvents={enabled ? 'auto' : 'none'}
      >
        {EFFECTS_PACKS.map((pack) => {
          const active = soundPack === pack.id
          return (
            <Card key={pack.id} style={active && styles.activePack}>
              <Touchable
                testID={`sound-pack-${pack.id}`}
                accessibilityRole="radio"
                feedback="row"
                checked={active}
                disabled={!enabled}
                accessibilityLabel={pack.name}
                onPress={() => {
                  void set('soundPack', pack.id)
                  void set('voice', 'matching')
                }}
                style={styles.packHeader}
              >
                <IconTile
                  icon={SpeakerHighIcon}
                  color={active ? theme.settingsIcon.sounds : theme.neutral.textMuted}
                />
                <Text
                  variant="heading"
                  tone={active ? 'primary' : 'secondary'}
                  weight={active ? '700' : '600'}
                  style={styles.packName}
                >
                  {pack.name}
                </Text>
                <RadioIndicator selected={active} accent={theme.settingsIcon.sounds} size="lg" />
              </Touchable>
              {active && (
                <View style={styles.previewStrip}>
                  {PACK_PREVIEW_ROWS.map((row, rowIndex) => (
                    <View
                      key={rowIndex}
                      style={[styles.previewRow, rowIndex > 0 && styles.previewRowDivider]}
                    >
                      {row.map((cue, index) => {
                        const { icon: CueIcon, color } = SOUND_CUE_VISUALS[cue.slot]
                        return (
                          <Touchable
                            key={cue.label}
                            testID={`sound-cue-${cue.slot.replaceAll('.', '-')}`}
                            feedback="row"
                            accessibilityLabel={`Play ${cue.label}`}
                            onPress={() => playPackSound(pack.id, cue.slot)}
                            style={[styles.preview, index > 0 && styles.previewDivider]}
                          >
                            <CueIcon size={theme.iconSize.xl} color={color} weight="duotone" />
                            <Text variant="caption" tone="muted" style={styles.centered}>
                              {cue.label}
                            </Text>
                          </Touchable>
                        )
                      })}
                    </View>
                  ))}
                </View>
              )}
            </Card>
          )
        })}
      </View>

      <SettingsSectionTitle>Voice</SettingsSectionTitle>
      <SettingsCard>
        <SettingsRow
          focusId="voice"
          icon={ChatTextIcon}
          iconColor={theme.palette.teal.color}
          label="Voice"
          right={
            <Select
              options={VOICE_PACKS.map((pack) => ({ label: pack.name, value: pack.id }))}
              value={resolvedVoiceId(voice, soundPack)}
              onChange={(next) =>
                void set('voice', next).then(
                  () => previewAlertSound(VOICE_LEVEL_INFO.standard.preview),
                  () => undefined,
                )
              }
              style={styles.voiceSelect}
              testID="voice-select"
            />
          }
        >
          <View style={styles.voiceLevel}>
            <SegmentedToggle
              fullWidth
              options={[...VOICE_LEVELS]}
              value={voiceLevel}
              onChange={(next) =>
                void set('voiceLevel', next).then(
                  () => previewAlertSound(VOICE_LEVEL_INFO[next].preview),
                  () => undefined,
                )
              }
            />
            <Text variant="hint" tone="muted" style={styles.centered}>
              {VOICE_LEVEL_INFO[voiceLevel].description}
            </Text>
          </View>
        </SettingsRow>
      </SettingsCard>

      <SettingsSectionTitle>My sounds</SettingsSectionTitle>
      <InlineError
        message={
          libraryAction.error ??
          (loadError ? 'My sounds could not be loaded. Try opening this screen again.' : null)
        }
      />
      <View ref={mySoundsFocus.targetRef} onLayout={mySoundsFocus.onLayout} collapsable={false}>
        <Card style={mySoundsFocus.highlighted && styles.activePack}>
          {library.sounds.map((sound) => {
            const editingName = editingId === sound.id
            return (
              <View key={sound.id} style={styles.soundRow}>
                {editingName ? (
                  <TextInput
                    allowFontScaling={false}
                    value={name}
                    onChangeText={setName}
                    maxLength={60}
                    placeholder={sound.name}
                    placeholderTextColor={theme.neutral.textMuted}
                    style={styles.nameInput}
                    autoFocus
                    onBlur={() => commitName(sound.id, sound.name)}
                    onSubmitEditing={() => commitName(sound.id, sound.name)}
                  />
                ) : (
                  <Text variant="body" weight="600" style={styles.soundName} numberOfLines={1}>
                    {sound.name}
                  </Text>
                )}
                {editingName ? (
                  <Button
                    label="Save"
                    size="sm"
                    disabled={busy || !name.trim()}
                    onPress={() => commitName(sound.id, sound.name)}
                  />
                ) : (
                  <>
                    <IconButton
                      icon={SpeakerHighIcon}
                      accessibilityLabel={`Play ${sound.name}`}
                      onPress={() => previewMySound(sound.id)}
                    />
                    <IconButton
                      icon={PencilSimpleIcon}
                      accessibilityLabel={`Rename ${sound.name}`}
                      disabled={busy}
                      onPress={() => {
                        setName(sound.name)
                        setEditingId(sound.id)
                      }}
                    />
                    <IconButton
                      icon={TrashSimpleIcon}
                      accessibilityLabel={`Delete ${sound.name}`}
                      disabled={busy}
                      onPress={() => setDeleteId(sound.id)}
                    />
                  </>
                )}
              </View>
            )
          })}
          <Touchable
            feedback="row"
            accessibilityLabel="Add sound"
            disabled={busy}
            onPress={addSound}
            style={styles.addRow}
          >
            <IconTile
              icon={PlusIcon}
              color={theme.settingsIcon.sounds}
              weight="bold"
              outline={theme.neutral.border}
            />
            <Text variant="label" tone="pink">
              Add sound
            </Text>
          </Touchable>
        </Card>
      </View>
      <Text variant="hint" tone="muted" style={styles.sectionNote}>
        WAV, M4A or MP3, up to 2 MB and 15 seconds. Custom alerts can play any of these.
      </Text>

      {library.sounds.length > 0 && (
        <>
          <SettingsSectionTitle>Overrides</SettingsSectionTitle>
          <InlineError message={overrideAction.error} />
          <Card>
            {SOUND_OVERRIDE_SLOTS.map(({ slot, label }) => (
              <View key={slot} style={styles.soundRow}>
                <Text variant="body" weight="600" style={styles.soundName}>
                  {label}
                </Text>
                <Select
                  options={overrideOptions}
                  value={library.overrides[slot] ?? PACK_OPTION}
                  onChange={(id) =>
                    run(overrideAction, slot, () =>
                      setSoundOverride(slot, id === PACK_OPTION ? null : id),
                    )
                  }
                  style={styles.overrideSelect}
                />
              </View>
            ))}
          </Card>
          <Text variant="hint" tone="muted" style={styles.sectionNote}>
            A set override plays instead of the selected pack's sound.
          </Text>
        </>
      )}
      <ConfirmModal
        visible={deleteId !== null}
        title="Delete sound"
        message="Delete this sound? Its overrides return to the pack, and alerts using it play the pack sound."
        confirmLabel="Delete"
        destructive
        onCancel={() => setDeleteId(null)}
        onConfirm={() => {
          const id = deleteId
          setDeleteId(null)
          if (id) run(libraryAction, `delete:${id}`, () => deleteMySound(id))
        }}
      />
    </Page>
  )
}

const useStyles = createThemedStyles((t) => ({
  packList: { gap: theme.space.sm },
  sourceSelect: { width: 150 },
  sourceDescription: {
    marginLeft: 58,
    marginRight: 14,
    marginBottom: 14,
  },
  voiceSelect: { width: 170 },
  voiceLevel: { gap: 10, marginHorizontal: 14, marginBottom: 14 },
  centered: { textAlign: 'center' },
  disabledPacks: { opacity: 0.5 },
  activePack: { borderColor: t.palette.pink.color },
  packHeader: {
    minHeight: 68,
    paddingHorizontal: theme.space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.md,
  },
  packName: { flex: 1 },
  nameInput: {
    flex: 1,
    minHeight: 40,
    borderWidth: 1,
    borderColor: t.neutral.border,
    borderRadius: theme.radius.sm,
    paddingHorizontal: theme.space.md,
    color: t.neutral.textPrimary,
  },
  previewStrip: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.neutral.border },
  previewRow: { flexDirection: 'row' },
  previewRowDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: t.neutral.border,
  },
  preview: {
    flex: 1,
    minHeight: 68,
    justifyContent: 'center',
    alignItems: 'center',
    gap: theme.space.xs,
    paddingHorizontal: theme.space.xs,
  },
  previewDivider: {
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: t.neutral.border,
  },
  addRow: {
    minHeight: 56,
    paddingHorizontal: theme.space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.md,
  },
  soundRow: {
    minHeight: 56,
    paddingHorizontal: theme.space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.neutral.border,
  },
  soundName: { flex: 1 },
  overrideSelect: { width: 170 },
  sectionNote: { marginHorizontal: theme.space.xs },
}))
