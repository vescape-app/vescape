import { ImagesSquareIcon } from 'phosphor-react-native'

import { EdgeDrawer } from '@/components/overlays/EdgeDrawer'
import type { Overlay } from '@/components/overlays/useOverlay'
import { MediaHistoryGallery } from '@/modules/history/components/MediaHistoryGallery'
import type { MediaAssetInput, MediaHistoryAsset } from '@/modules/history/lib/mediaHistory'

interface HistoryRideMediaDrawerProps {
  overlay: Overlay
  assets: MediaHistoryAsset[]
  unmatched: MediaAssetInput[]
  loading: boolean
  error: string | null
  onAdd: () => void
  onOpenMedia: (asset: MediaAssetInput) => void
}

export function HistoryRideMediaDrawer({
  overlay,
  assets,
  unmatched,
  loading,
  error,
  onAdd,
  onOpenMedia,
}: HistoryRideMediaDrawerProps) {
  return (
    <EdgeDrawer {...overlay.props} title="Favorite Media" icon={ImagesSquareIcon}>
      <MediaHistoryGallery
        assets={assets}
        unmatched={unmatched}
        loading={loading}
        error={error}
        onAdd={onAdd}
        onOpenAsset={(asset) => overlay.closeThen(() => onOpenMedia(asset))}
      />
    </EdgeDrawer>
  )
}
