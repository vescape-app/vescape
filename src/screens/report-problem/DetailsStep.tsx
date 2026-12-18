import { Image } from 'expo-image'
import { FileIcon, ImageIcon, PaperclipIcon, VideoIcon, XIcon } from 'phosphor-react-native'
import { Pressable, StyleSheet, View } from 'react-native'

import { Button } from '@/components/base/Button'
import { Text } from '@/components/base/Text'
import { Input } from '@/components/forms/Input'
import { theme } from '@/constants/theme'
import { formatBytes } from '@/helpers/format'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import {
  MAX_CONTACT_LENGTH,
  MAX_MESSAGE_LENGTH,
} from '@/screens/report-problem/problemReportProtocol'
import type { DraftFile, ProblemReport } from '@/screens/report-problem/useProblemReport'

function RemoveButton({ file, onRemove }: { file: DraftFile; onRemove: (key: string) => void }) {
  const neutral = useResolvedNeutralColors()
  return (
    <Pressable
      accessibilityLabel={`Remove ${file.filename}`}
      hitSlop={8}
      onPress={() => onRemove(file.key)}
      style={[styles.remove, { backgroundColor: neutral.surfaceDeep }]}
    >
      <XIcon size={12} color={neutral.textSecondary} weight="bold" />
    </Pressable>
  )
}

function FileChip({ file, onRemove }: { file: DraftFile; onRemove: (key: string) => void }) {
  const neutral = useResolvedNeutralColors()
  const ChipIcon = file.preview === 'video' ? VideoIcon : FileIcon
  return (
    <View style={[styles.chip, { backgroundColor: neutral.surface, borderColor: neutral.border }]}>
      <ChipIcon size={16} color={neutral.textSecondary} weight="duotone" />
      <View style={styles.chipBody}>
        <Text style={styles.chipName} numberOfLines={1}>
          {file.filename}
        </Text>
        <Text style={styles.chipSize}>{formatBytes(file.bytes)}</Text>
      </View>
      <RemoveButton file={file} onRemove={onRemove} />
    </View>
  )
}

export function DetailsStep({ report }: { report: ProblemReport }) {
  const neutral = useResolvedNeutralColors()
  const images = report.files.filter((file) => file.preview === 'image')
  const others = report.files.filter((file) => file.preview !== 'image')
  const canAttach = report.slotsLeft > 0

  return (
    <View style={styles.container}>
      <View style={styles.field}>
        <Text style={styles.label}>What happened</Text>
        <Input
          testID="report-message"
          value={report.message}
          onChangeText={report.setMessage}
          placeholder="What did you do, what did you expect, and what happened instead?"
          multiline
          maxLength={MAX_MESSAGE_LENGTH}
          textAlignVertical="top"
          style={styles.message}
        />
      </View>
      <View style={styles.field}>
        <Text style={styles.label}>Contact (optional)</Text>
        <Input
          testID="report-contact"
          value={report.contact}
          onChangeText={report.setContact}
          placeholder="Email or Discord handle"
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={MAX_CONTACT_LENGTH}
        />
        {report.contactFromAccount ? (
          <Text style={styles.note}>
            Filled in from your Vescape Account. Only used to reply about this report.
          </Text>
        ) : null}
      </View>
      <View style={styles.field}>
        <Text style={styles.label}>Attachments</Text>
        <View style={styles.attachRow}>
          <Button
            label="Photos / Videos"
            icon={ImageIcon}
            iconColor={theme.palette.sky.color}
            iconWeight="duotone"
            variant="secondary"
            size="sm"
            disabled={!canAttach}
            onPress={report.pickMedia}
            style={styles.attachButton}
          />
          <Button
            label="Any file"
            icon={PaperclipIcon}
            iconColor={theme.palette.violet.color}
            iconWeight="duotone"
            variant="secondary"
            size="sm"
            disabled={!canAttach}
            onPress={report.pickFile}
            style={styles.attachButton}
          />
        </View>
        {images.length > 0 ? (
          <View style={styles.thumbs}>
            {images.map((file) => (
              <View key={file.key} style={[styles.thumb, { backgroundColor: neutral.surface }]}>
                <Image source={{ uri: file.uri }} style={styles.thumbImage} contentFit="cover" />
                <View style={styles.thumbRemove}>
                  <RemoveButton file={file} onRemove={report.removeFile} />
                </View>
              </View>
            ))}
          </View>
        ) : null}
        {others.map((file) => (
          <FileChip key={file.key} file={file} onRemove={report.removeFile} />
        ))}
        <Text style={styles.note}>
          {report.fileNotice ?? 'Up to 10 files, 1 GB each. Screen recordings help a lot.'}
        </Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    gap: 18,
  },
  field: {
    gap: 8,
  },
  label: {
    color: theme.neutral.textSecondary,
    fontSize: 13,
    fontWeight: '700',
    marginLeft: 4,
  },
  message: {
    minHeight: 132,
  },
  note: {
    color: theme.neutral.textMuted,
    fontSize: 12,
    marginLeft: 4,
  },
  attachRow: {
    flexDirection: 'row',
    gap: 8,
  },
  attachButton: {
    flex: 1,
  },
  thumbs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  thumb: {
    width: 76,
    height: 76,
    borderRadius: 10,
    overflow: 'hidden',
  },
  thumbImage: {
    width: '100%',
    height: '100%',
  },
  thumbRemove: {
    position: 'absolute',
    top: 4,
    right: 4,
  },
  remove: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  chipBody: {
    flex: 1,
    gap: 2,
  },
  chipName: {
    color: theme.neutral.textPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  chipSize: {
    color: theme.neutral.textMuted,
    fontSize: 12,
  },
})
