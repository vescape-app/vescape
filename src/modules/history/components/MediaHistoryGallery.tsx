import { Image } from 'expo-image'
import { ImagesSquareIcon, PlayIcon, PlusIcon } from 'phosphor-react-native'
import { View, useWindowDimensions } from 'react-native'

import { Button } from '@/components/base/Button'
import { InlineError } from '@/components/base/InlineError'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { theme } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import type { MediaAssetInput, MediaHistoryAsset } from '@/modules/history/lib/mediaHistory'

const GRID_COLUMNS = 4
const GRID_GAP = 6
const DRAWER_HORIZONTAL_PADDING = 12

function MediaGrid({
  assets,
  tileSize,
  onOpenAsset,
}: {
  assets: readonly MediaAssetInput[]
  tileSize: number
  onOpenAsset: (asset: MediaAssetInput) => void
}) {
  const styles = useStyles()
  return (
    <View style={styles.grid}>
      {assets.map((asset) => (
        <Touchable
          key={asset.id}
          accessibilityLabel={`Open ${asset.mediaType}`}
          onPress={() => onOpenAsset(asset)}
          style={[styles.tile, { width: tileSize, height: tileSize }]}
        >
          <Image source={asset.uri} contentFit="cover" style={styles.thumbnail} />
          {asset.mediaType === 'video' ? (
            <View style={styles.videoBadge}>
              <PlayIcon size={10} color={theme.palette.purple.text} weight="fill" />
            </View>
          ) : null}
        </Touchable>
      ))}
    </View>
  )
}

export function MediaHistoryGallery({
  assets,
  unmatched,
  loading,
  error,
  onAdd,
  onOpenAsset,
}: {
  assets: MediaHistoryAsset[]
  unmatched: MediaAssetInput[]
  loading: boolean
  error: string | null
  onAdd: () => void
  onOpenAsset: (asset: MediaAssetInput) => void
}) {
  const styles = useStyles()
  const { width } = useWindowDimensions()

  const tileSize =
    (width - DRAWER_HORIZONTAL_PADDING * 2 - GRID_GAP * (GRID_COLUMNS - 1)) / GRID_COLUMNS
  return (
    <View style={styles.container}>
      {assets.length === 0 && unmatched.length === 0 ? (
        <View style={styles.empty}>
          <ImagesSquareIcon size={28} color={theme.neutral.textMuted} weight="duotone" />
          <Text variant="hint" tone="secondary" weight="600" style={styles.emptyText}>
            Add photos and videos captured during this Favorite to see them on the map.
          </Text>
        </View>
      ) : (
        <MediaGrid assets={assets} tileSize={tileSize} onOpenAsset={onOpenAsset} />
      )}
      {unmatched.length > 0 ? (
        <>
          <Text variant="hint" tone="secondary" weight="800" style={styles.sectionTitle}>
            Outside this Favorite
          </Text>
          <Text variant="caption" tone="muted" weight="600" style={styles.note}>
            No capture time inside the Favorite. Shown here, but not on the map.
          </Text>
          <MediaGrid assets={unmatched} tileSize={tileSize} onOpenAsset={onOpenAsset} />
        </>
      ) : null}
      <InlineError message={error} align="center" />
      <Button
        label="Add Photos & Videos"
        icon={PlusIcon}
        variant="secondary"
        loading={loading}
        onPress={onAdd}
      />
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
  container: {
    gap: 12,
    paddingBottom: 4,
  },
  empty: {
    alignItems: 'center',
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  emptyText: { textAlign: 'center' },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: GRID_GAP,
  },
  tile: {
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: t.neutral.surfaceDeep,
  },
  thumbnail: {
    width: '100%',
    height: '100%',
  },
  videoBadge: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.alpha(t.neutral.surfaceDeep, 0.6),
  },
  sectionTitle: { marginTop: 4 },
  note: { textAlign: 'center' },
}))
