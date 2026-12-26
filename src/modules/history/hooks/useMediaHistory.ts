import { useEffect, useMemo } from 'react'
import * as ImagePicker from 'expo-image-picker'
import {
  getFavoriteMedia,
  importFavoriteMedia,
  type FavoriteMedia,
  type ImportFavoriteMediaOptions,
} from 'vescape-core'

import {
  matchMediaHistoryAssets,
  resolvePickedAssetCreationTime,
  type MediaAssetInput,
  type MediaHistoryAsset,
} from '@/modules/history/lib/mediaHistory'
import type {
  HistoryGpsSample,
  HistoryMarker,
  HistorySession,
} from '@/modules/history/store/historyStore'
import { useAsyncAction } from '@/hooks/useAsyncAction'
import { useAsyncRead } from '@/hooks/useAsyncRead'
import { errorMessage } from '@/helpers/error'

const NO_ASSETS: MediaHistoryAsset[] = []
const NO_UNMATCHED: MediaAssetInput[] = []
async function pickFavoriteMedia(favoriteId: string): Promise<ImportFavoriteMediaOptions[]> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images', 'videos'],
    allowsMultipleSelection: true,
    exif: true,
    quality: 1,
  })
  if (result.canceled) return []
  return result.assets.map((asset) => {
    const capturedAtMs = resolvePickedAssetCreationTime({
      exif: asset.exif,
      filename: asset.fileName ?? '',
    })
    return {
      favoriteId,
      uri: asset.uri,
      ...(capturedAtMs == null ? {} : { capturedAtMs }),
      mimeType: asset.mimeType ?? (asset.type === 'video' ? 'video/mp4' : 'image/jpeg'),
      mediaKind: asset.type === 'video' ? ('video' as const) : ('photo' as const),
    }
  })
}

function toMediaAsset(media: FavoriteMedia): MediaAssetInput {
  return {
    id: media.id,
    uri: media.uri,
    filename: media.filename,
    mediaType: media.mediaKind,
    creationTime: media.capturedAtMs ?? Number.NaN,
  }
}

export function useFavoriteMedia({
  favoriteId,
  selectedSession,
  gpsSamples,
  markers,
}: {
  favoriteId: string | null
  selectedSession: HistorySession | null
  gpsSamples: HistoryGpsSample[]
  markers: HistoryMarker[]
}) {
  const readKey = selectedSession ? favoriteId : null
  const read = useAsyncRead(
    async () => (readKey ? (await getFavoriteMedia(readKey)).map(toMediaAsset) : NO_UNMATCHED),
    NO_UNMATCHED,
    readKey ?? '',
  )
  const { run, pending, error, clearError } = useAsyncAction()
  const stored = read.value

  useEffect(() => clearError(), [readKey, clearError])

  const add = async () => {
    if (!readKey) return
    await run(
      async () => {
        const picked = await pickFavoriteMedia(readKey)
        if (picked.length === 0) return
        const imports = await Promise.allSettled(picked.map((media) => importFavoriteMedia(media)))
        read.reload()
        const failedCount = imports.filter((result) => result.status === 'rejected').length
        if (failedCount > 0) {
          throw new Error(`Could not save ${failedCount} of ${picked.length} Favorite Media items`)
        }
      },
      (cause) => errorMessage(cause, 'Could not save Favorite Media'),
    )
  }

  const { assets, unmatched } = useMemo(() => {
    if (!selectedSession || stored.length === 0) {
      return { assets: NO_ASSETS, unmatched: NO_UNMATCHED }
    }
    const matched = matchMediaHistoryAssets({
      assets: stored,
      gpsSamples,
      markers,
      startAtMs: selectedSession.startAtMs,
      endAtMs: selectedSession.endAtMs,
    })
    const matchedIds = new Set(matched.map((asset) => asset.id))
    return {
      assets: matched,
      unmatched: stored.filter((asset) => !matchedIds.has(asset.id)),
    }
  }, [gpsSamples, markers, selectedSession, stored])

  return {
    assets,
    unmatched,
    loading: pending,
    error: error ?? (read.error ? errorMessage(read.error, 'Could not read Favorite Media') : null),
    add,
  }
}
