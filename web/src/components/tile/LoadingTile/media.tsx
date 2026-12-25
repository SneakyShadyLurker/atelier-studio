import { useCachedMedia } from '../../../hooks/useCachedMedia';
import { useAtelierStore } from '../../../store/atelier';
import { Silk } from '../../Silk';
import styles from './index.module.css';

interface LoadingTileMediaProps {
  tileId: string;
  batchId: string;
  queued: boolean;
  isVideo: boolean;
  sourceStillUrl?: string | undefined;
}

/**
 * What stands where the picture will be: silk, hanging still while the tile is
 * queued, and under it the partial preview or the still of a clip.
 */
export function LoadingTileMedia({ tileId, batchId, queued, isVideo, sourceStillUrl }: LoadingTileMediaProps) {
  const previewState = useAtelierStore((state) => state.previews.get(tileId));
  const progress = useAtelierStore((state) => state.tileProgress[tileId]?.progress);
  const preview = queued ? undefined : previewState?.url;
  const pass = preview !== undefined ? Math.min(previewState?.index ?? 0, 5) : undefined;
  // A live partial preview (cloud image gen) wins; otherwise, for a video
  // render, veil the uploaded source still so the user watches the frame being
  // animated through the multi-minute wait instead of bare silk.
  // The source still is an authenticated no-store thumbnail: read it through
  // the session media cache so a virtualized remount does not download again.
  const sourceStill = useCachedMedia(isVideo && !queued ? sourceStillUrl : undefined);
  const sourceBackdrop = preview === undefined && isVideo && !queued ? sourceStill.src : undefined;
  const backdrop = preview ?? sourceBackdrop;
  return (
    <>
      {backdrop !== undefined && (
        <img
          className={styles.preview}
          src={backdrop}
          alt=""
          aria-hidden="true"
          decoding="async"
          data-pass={pass}
          data-source={sourceBackdrop !== undefined ? 'true' : undefined}
        />
      )}
      <Silk sheet={batchId} tile={tileId} awake={!queued} develop={progress} sheer={backdrop !== undefined} />
    </>
  );
}
