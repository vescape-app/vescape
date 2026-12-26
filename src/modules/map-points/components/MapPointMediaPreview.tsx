import { useEventListener } from 'expo'
import { Image } from 'expo-image'
import { VideoView, useVideoPlayer } from 'expo-video'
import {
  CaretLeftIcon,
  CaretRightIcon,
  ImagesSquareIcon,
  PlayIcon,
  XIcon,
} from 'phosphor-react-native'
import { useMemo, useState } from 'react'
import { Modal, StyleSheet, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import type { MapPointMediaAsset } from '@/modules/map-points/store/mapPointPhotoFiles'

import { IconButton } from '@/components/base/IconButton'
import { InlineError } from '@/components/base/InlineError'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { theme } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'

const GRID_COLUMNS = 4
const GRID_GAP = 6

function MapPointVideoAsset({ asset }: { asset: MapPointMediaAsset }) {
  const [unavailable, setUnavailable] = useState(false)
  const player = useVideoPlayer(asset.uri, (instance) => {
    instance.play()
  })
  useEventListener(player, 'statusChange', ({ status }) => setUnavailable(status === 'error'))
  return (
    <>
      <VideoView
        player={player}
        nativeControls
        contentFit="contain"
        surfaceType="textureView"
        style={StyleSheet.absoluteFill}
      />
      {unavailable ? <InlineError message="Video unavailable" /> : null}
    </>
  )
}

function MapPointPhotoAsset({ asset }: { asset: MapPointMediaAsset }) {
  const [unavailable, setUnavailable] = useState(false)
  return (
    <>
      <Image
        source={asset.uri}
        contentFit="contain"
        style={StyleSheet.absoluteFill}
        onError={() => setUnavailable(true)}
      />
      {unavailable ? <InlineError message="Photo unavailable" /> : null}
    </>
  )
}

function MapPointMediaViewer({
  assets,
  initialAssetId,
  onClose,
}: {
  assets: readonly MapPointMediaAsset[]
  initialAssetId: string
  onClose: () => void
}) {
  const styles = useStyles()
  const insets = useSafeAreaInsets()
  const orderedAssets = useMemo(
    () => [...assets].sort((a, b) => a.id.localeCompare(b.id)),
    [assets],
  )
  const [index, setIndex] = useState(() => {
    const initialIndex = orderedAssets.findIndex((asset) => asset.id === initialAssetId)
    return initialIndex >= 0 ? initialIndex : 0
  })
  const asset = orderedAssets[Math.min(index, orderedAssets.length - 1)]

  if (!asset) return null

  return (
    <Modal visible animationType="fade" onRequestClose={onClose}>
      <View style={styles.viewerContainer}>
        {asset.mediaType === 'video' ? (
          <MapPointVideoAsset key={asset.id} asset={asset} />
        ) : (
          <MapPointPhotoAsset key={asset.id} asset={asset} />
        )}
        <IconButton
          icon={XIcon}
          onPress={onClose}
          style={[styles.close, { top: Math.max(insets.top + 10, 20) }]}
        />
        {orderedAssets.length > 1 ? (
          <>
            <IconButton
              icon={CaretLeftIcon}
              onPress={() => setIndex((current) => Math.max(0, current - 1))}
              disabled={index === 0}
              style={styles.previous}
            />
            <IconButton
              icon={CaretRightIcon}
              onPress={() => setIndex((current) => Math.min(orderedAssets.length - 1, current + 1))}
              disabled={index === orderedAssets.length - 1}
              style={styles.next}
            />
            <Text
              variant="hint"
              weight="800"
              style={[styles.position, { bottom: Math.max(insets.bottom, 12) }]}
            >
              {index + 1} / {orderedAssets.length}
            </Text>
          </>
        ) : null}
      </View>
    </Modal>
  )
}

export function MapPointMediaPreview({
  assets,
  onRemove,
}: {
  assets: readonly MapPointMediaAsset[]
  onRemove?: (asset: MapPointMediaAsset) => void
}) {
  const styles = useStyles()
  const { width } = useWindowDimensions()
  const [openAssetId, setOpenAssetId] = useState<string | null>(null)
  const tileSize = Math.max(
    54,
    Math.min(76, (width - 48 - GRID_GAP * (GRID_COLUMNS - 1)) / GRID_COLUMNS),
  )

  if (assets.length === 0) {
    return (
      <View style={styles.empty}>
        <ImagesSquareIcon size={24} color={theme.neutral.textMuted} weight="duotone" />
        <Text variant="hint" tone="secondary" weight="600" style={styles.emptyText}>
          Add photos and videos for this feature.
        </Text>
      </View>
    )
  }

  return (
    <>
      <View style={styles.grid}>
        {assets.map((asset) => (
          <Touchable
            key={asset.id}
            accessibilityLabel={`Open ${asset.mediaType}`}
            onPress={() => setOpenAssetId(asset.id)}
            onLongPress={onRemove ? () => onRemove(asset) : undefined}
            style={[styles.tile, { width: tileSize, height: tileSize }]}
          >
            <Image source={asset.uri} contentFit="cover" style={styles.thumbnail} />
            {asset.mediaType === 'video' ? (
              <View style={[styles.badge, styles.videoBadge]}>
                <PlayIcon size={10} color={theme.palette.purple.text} weight="fill" />
              </View>
            ) : null}
            {onRemove ? (
              <Touchable
                accessibilityLabel={`Remove ${asset.mediaType}`}
                hitSlop={8}
                onPress={() => onRemove(asset)}
                style={[styles.badge, styles.removeBadge]}
              >
                <XIcon size={10} color={theme.status.error.text} weight="bold" />
              </Touchable>
            ) : null}
          </Touchable>
        ))}
      </View>
      {openAssetId ? (
        <MapPointMediaViewer
          assets={assets}
          initialAssetId={openAssetId}
          onClose={() => setOpenAssetId(null)}
        />
      ) : null}
    </>
  )
}

const useStyles = createThemedStyles((t) => ({
  empty: {
    alignItems: 'center',
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  emptyText: {
    textAlign: 'center',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: GRID_GAP,
  },
  tile: {
    borderRadius: theme.radius.sm,
    overflow: 'hidden',
    backgroundColor: t.neutral.surfaceDeep,
  },
  thumbnail: {
    width: '100%',
    height: '100%',
  },
  badge: {
    position: 'absolute',
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.alpha(t.neutral.surfaceDeep, 0.8),
  },
  videoBadge: {
    right: 4,
    bottom: 4,
  },
  removeBadge: {
    left: 4,
    top: 4,
  },
  viewerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.neutral.surfaceDeep,
  },
  close: {
    position: 'absolute',
    right: 10,
  },
  previous: {
    position: 'absolute',
    left: 10,
    top: '50%',
  },
  next: {
    position: 'absolute',
    right: 10,
    top: '50%',
  },
  position: {
    position: 'absolute',
    fontVariant: ['tabular-nums'],
  },
}))
