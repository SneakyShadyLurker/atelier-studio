import { useRef, useState } from 'react';
import { refImageThumbUrl } from '../../api/uploads';
import { ACCEPTED_REF_ACCEPT } from '../../components/Composer/RefImageRow';
import { I } from '../../components/icons/I';
import { DialogShell } from '../../components/DialogShell';
import { useAttachRefImages } from '../../hooks/useAttachRefImages';
import { useCachedMedia } from '../../hooks/useCachedMedia';
import type { ComposerController } from '../../hooks/useComposerController';
import type { Desk } from './useDesk';
import styles from './Compose.module.css';

function Thumbnail({ url, alt }: { url: string; alt: string }) {
  const { src } = useCachedMedia(url);
  return <img src={src} width={56} height={56} alt={alt} decoding="async" />;
}

export function Attachments({ controls, desk }: { controls: ComposerController; desk: Desk }) {
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const attach = useAttachRefImages();
  const { refImages, isI2VMode, i2vSourceUploadId, maxRefImages, sourceUploading } = controls;
  const caption = controls.isExtendMode ? 'Handoff frame' : 'Source still';
  const notice = sourceUploading ? 'Uploading source still' : !desk.front && controls.sourceFailed ? 'Source still upload failed' : '';
  const composing = Boolean(i2vSourceUploadId && controls.resolving > 0);
  const status = notice || (composing ? 'Composing motion…' : '');
  const full = refImages.length >= maxRefImages;
  const close = () => { setOpen(false); };
  function add(files: readonly File[]) {
    if (!files.length || !desk.activate('attach')) return;
    if (isI2VMode) void controls.uploadSourceStill(files);
    else if (!full) controls.enqueueFiles(files);
    else void attach(files, { mode: 'replace-last', capacity: maxRefImages, maxRefBytesPerBatch: desk.model?.maxRefBytesPerBatch });
  }
  const label = refImages.length ? 'References (' + String(refImages.length) + ')' : 'Attach';
  const action = isI2VMode ? i2vSourceUploadId ? 'Replace source still' : 'Add source still'
    : full ? 'Replace last reference' : 'Attach reference images';
  return <>
    <button type="button" inert={desk.changing || undefined} aria-haspopup="dialog" aria-expanded={open} onClick={() => { setOpen(true); }}
      aria-label={isI2VMode ? caption + (i2vSourceUploadId ? ', selected' : '') + (status ? ', ' + status : '') : label}>
      {isI2VMode ? <>
        <span className={styles.sourceThumb} data-composing={composing || undefined}>
          {i2vSourceUploadId ? <Thumbnail url={refImageThumbUrl(i2vSourceUploadId)} alt="" /> : <I.image />}
          {notice && <span aria-hidden="true">{sourceUploading ? '…' : '!'}</span>}
        </span>
        <span className={styles.sourceLabel}>{caption}</span>
      </> : <>
        <I.paperclip className={styles.shortIcon} />
        <span className={styles.wordLabel}>{label}</span>
        {refImages.length > 0 && <span className={styles.shortIcon}>{refImages.length}</span>}
      </>}
    </button>
    <DialogShell label={isI2VMode ? 'Source still' : 'References'} open={open} onCancel={close}>
      <div className={styles.panel}>
        <div className={styles.tools} data-lit="">
          <button type="button" onClick={close}>Done</button>
          <button ref={change} type="button" onClick={() => { input.current?.click(); }} disabled={sourceUploading}>{action}</button>
          <input ref={input} hidden type="file" multiple={!isI2VMode && !full} accept={ACCEPTED_REF_ACCEPT}
            aria-label={isI2VMode ? 'Source still upload' : 'Reference image upload'}
            onChange={event => { add(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = ''; }} />
        </div>
        {isI2VMode ? <>
          <p>{i2vSourceUploadId
            ? controls.isExtendMode ? 'Last frame of the previous clip' : 'The frame to animate'
            : 'Pick the frame to animate'}</p>
          {i2vSourceUploadId && <div className={styles.tools}>
            <Thumbnail url={refImageThumbUrl(i2vSourceUploadId)} alt="Source still" />
            <button type="button" disabled={sourceUploading}
              onClick={() => { if (desk.activate('attach')) {
                controls.clearSourceStill();
                change.current?.focus();
              } }}>Remove source still</button>
          </div>}
          {status && <span role="status">{status}</span>}
          {refImages.length > 0 && <p>Remove image references to make a video.</p>}
        </> : <p>Maximum {maxRefImages} reference {maxRefImages === 1 ? 'image' : 'images'}</p>}
        {refImages.map((ref, i) => <div key={ref.clientId} className={styles.tools}>
            <Thumbnail url={ref.previewUrl} alt={'Reference image ' + String(i + 1)} />
            {ref.status === 'uploading' && <span role="status">Uploading</span>}
            {ref.status === 'error' && <span role="alert">{ref.error ?? 'Upload failed'}</span>}
            <button type="button" disabled={ref.status === 'uploading'} aria-label={'Remove reference image ' + String(i + 1)}
              onClick={() => {
                if (!desk.activate('attach')) return;
                controls.removeRef(ref);
                change.current?.focus();
              }}>Remove</button>
        </div>)}
      </div>
    </DialogShell>
  </>;
}
