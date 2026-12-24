import { refImageThumbUrl } from '../../api/uploads';
import { useAttachRefImages } from '../../hooks/useAttachRefImages';
import { useCachedMedia } from '../../hooks/useCachedMedia';
import { MAX_REF_IMAGES_FALLBACK, useAtelierStore } from '../../store/atelier';
import type { Model } from '@atelier/shared';
import styles from './Strip.module.css';

function Preview({ url }: { url: string }) {
  const { src } = useCachedMedia(url);
  return src ? <img src={src} alt="" draggable={false} /> : null;
}

export function useHasDraft() {
  return useAtelierStore(({ draft }) => !!draft.prompt || draft.refImages.length > 0 || !!draft.motionPrompt || !!draft.i2vSourceUploadId);
}

export function EmptyFrame({ model, show }: { model: Model | undefined; show: () => void }) {
  const present = useHasDraft();
  const first = useAtelierStore(({ draft }) => draft.refImages[0]?.previewUrl);
  const source = useAtelierStore(({ draft }) => draft.i2vSourceUploadId);
  const preview = source ? refImageThumbUrl(source) : first;
  const attach = useAttachRefImages();
  return <div className={styles.empty} data-empty-frame=""
    onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
    onDrop={event => {
      if (!event.dataTransfer.files.length) return;
      event.preventDefault();
      show();
      void attach(Array.from(event.dataTransfer.files), {
        mode: 'append', capacity: model?.maxRefImages ?? MAX_REF_IMAGES_FALLBACK, maxRefBytesPerBatch: model?.maxRefBytesPerBatch,
      });
    }}>
    {preview && <Preview url={preview} />}
    <span>{present ? 'Draft' : 'New'}</span>
  </div>;
}
