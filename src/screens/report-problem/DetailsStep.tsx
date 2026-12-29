import { Image } from 'expo-image'
import { FileIcon, ImageIcon, PaperclipIcon, VideoIcon, XIcon } from 'phosphor-react-native'
import { View } from 'react-native'

import { Button } from '@/components/base/Button'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { Input } from '@/components/forms/Input'
import { theme } from '@/constants/theme'
import { formatBytes } from '@/helpers/format'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import {
  MAX_CONTACT_LENGTH,
  MAX_MESSAGE_LENGTH,
} from '@/screens/report-problem/problemReportProtocol'
import type { DraftFile, ProblemReport } from '@/screens/report-problem/useProblemReport'

function RemoveButton({ file, onRemove }: { file: DraftFile; onRemove: (key: string) => void }) {
  const styles = useStyles()
  const neutral = useResolvedNeutralColors()
  return (
    <Touchable
      accessibilityLabel={`Remove ${file.filename}`}
      hitSlop={8}
      onPress={() => onRemove(file.key)}
      style={styles.remove}
    >
      <XIcon size={theme.iconSize.xs} color={neutral.textSecondary} weight="bold" />
    </Touchable>
  )
}

function FileChip({ file, onRemove }: { file: DraftFile; onRemove: (key: string) => void }) {
  const styles = useStyles()
  const neutral = useResolvedNeutralColors()
  const ChipIcon = file.preview === 'video' ? VideoIcon : FileIcon
  return (
    <View style={styles.chip}>
      <ChipIcon size={theme.iconSize.md} color={neutral.textSecondary} weight="duotone" />
      <View style={styles.chipBody}>
        <Text variant="body" weight="600" numberOfLines={1}>
          {file.filename}
        </Text>
        <Text variant="hint" tone="muted">
          {formatBytes(file.bytes)}
        </Text>
      </View>
      <RemoveButton file={file} onRemove={onRemove} />
    </View>
  )
}

export function DetailsStep({ report }: { report: ProblemReport }) {
  const styles = useStyles()
  const images = report.files.filter((file) => file.preview === 'image')
  const others = report.files.filter((file) => file.preview !== 'image')
  const canAttach = report.slotsLeft > 0

  return (
    <View style={styles.container}>
      <View style={styles.field}>
        <Text variant="detail" tone="secondary" weight="700" style={styles.inset}>
          What happened
        </Text>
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
        <Text variant="detail" tone="secondary" weight="700" style={styles.inset}>
          Contact (optional)
        </Text>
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
          <Text variant="hint" tone="muted" style={styles.inset}>
            Filled in from your Vescape Account. Only used to reply about this report.
          </Text>
        ) : null}
      </View>
      <View style={styles.field}>
        <Text variant="detail" tone="secondary" weight="700" style={styles.inset}>
          Attachments
        </Text>
        <View style={styles.attachRow}>
          <Button
            label="Photos / Videos"
            icon={ImageIcon}
            iconColor={theme.palette.sky.color}
            size="md"
            disabled={!canAttach}
            onPress={report.pickMedia}
            style={styles.attachButton}
          />
          <Button
            label="Any file"
            icon={PaperclipIcon}
            iconColor={theme.palette.violet.color}
            size="md"
            disabled={!canAttach}
            onPress={report.pickFile}
            style={styles.attachButton}
          />
        </View>
        {images.length > 0 ? (
          <View style={styles.thumbs}>
            {images.map((file) => (
              <View key={file.key} style={styles.thumb}>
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
        <Text variant="hint" tone="muted" style={styles.inset}>
          {report.fileNotice ?? 'Up to 10 files, 1 GB each. Screen recordings help a lot.'}
        </Text>
      </View>
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
  container: {
    gap: 18,
  },
  field: {
    gap: theme.space.sm,
  },
  inset: {
    marginLeft: theme.space.xs,
  },
  message: {
    minHeight: 132,
  },
  attachRow: {
    flexDirection: 'row',
    gap: theme.space.sm,
  },
  attachButton: {
    flex: 1,
  },
  thumbs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.space.sm,
  },
  thumb: {
    width: 76,
    height: 76,
    borderRadius: theme.radius.md,
    backgroundColor: t.neutral.surface,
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
    borderRadius: theme.radius.pill,
    backgroundColor: t.neutral.surfaceDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: theme.radius.md,
    backgroundColor: t.neutral.surface,
    borderColor: t.neutral.border,
    paddingHorizontal: theme.space.md,
    paddingVertical: 10,
  },
  chipBody: {
    flex: 1,
    gap: 2,
  },
}))
