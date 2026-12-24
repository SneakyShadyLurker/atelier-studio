import { useRef, useState, type ReactNode } from 'react';
import type { Studio } from '../../app/useStudio';
import { DialogShell } from '../../components/DialogShell';
import { captionText } from '../../lib/captionText';
import { archiveFocusAfterConfirm } from '../../lib/focus';
import ConfirmDialog from '../../components/ConfirmDialog';
import { appViewEquals, useAtelierStore } from '../../store/atelier';
import type { Picture } from '../strip/useStripItems';
import { timeLeft } from './timeLeft';
import { cut } from '../scene/cuts';
import styles from './Archive.module.css';

interface Props {
  studio: Studio;
  picture: Picture | undefined;
  now: number;
  moving: boolean;
  returnFocus: () => void;
  children: ReactNode;
}

export function ArchiveDesk({ studio, picture, now, moving, returnFocus, children }: Props) {
  const { view, onArchiveRestore, onArchivePermanentDelete, onArchivePurgeAll, purgeArchive, archiveQuery } = studio;
  const [confirm, setConfirm] = useState(false);
  const [prompt, setPrompt] = useState(false);
  const [busy, setBusy] = useState(false);
  const pressed = useRef(false);
  const ready = () => picture && !moving && !pressed.current && !purgeArchive.isPending &&
    appViewEquals(view, useAtelierStore.getState().view) &&
    archiveQuery.items.some(row => row.id === picture.tile.id);
  function mutate(action: Studio['onArchiveRestore']) {
    if (!picture || !ready()) return;
    pressed.current = true;
    setBusy(true);
    setConfirm(false);
    returnFocus();
    // Invalidation supplies the new list on success. A rejected write leaves
    // the same picture and focus in place. The mutation owns the error toast.
    void action(picture.tile.id).catch(() => undefined).finally(() => {
      pressed.current = false;
      setBusy(false);
    });
  }
  if (!picture) return <div className={styles.desk} data-lit="">{children}</div>;
  const { batch } = picture;
  const countdown = timeLeft(batch.createdAt, now);
  const disabled = busy || purgeArchive.isPending;
  return <div className={styles.desk} data-lit="" data-archive-desk={picture.tile.id} inert={moving || undefined}>
    <div className={styles.info}>
      <span ref={cut} className={styles.time} data-cut="wall">{countdown.label}</span>
      <span>{batch.modelLabel}</span>
      <span>{batch.ratio}</span>
    </div>
    <div className={styles.commands}>
      <button type="button" disabled={disabled} onClick={() => { mutate(onArchiveRestore); }}>Restore</button>
      {batch.prompt && <button type="button" aria-haspopup="dialog" aria-expanded={prompt}
        onClick={event => { event.currentTarget.focus({ preventScroll: true }); setPrompt(true); }}>Show full prompt</button>}
      <button type="button" disabled={disabled} onClick={event => {
        if (!ready()) return;
        event.currentTarget.focus({ preventScroll: true });
        setConfirm(true);
      }}>Delete</button>
    </div>
    <div className={styles.footer}>
      <span className={styles.excerpt}>{captionText(batch.prompt) ?? batch.prompt}</span>
      {children}
      <button type="button" disabled={disabled} onClick={event => {
        if (!ready()) return;
        event.currentTarget.focus({ preventScroll: true });
        onArchivePurgeAll();
      }}>Empty archive</button>
    </div>
    {prompt && <DialogShell open label="Full prompt" onCancel={() => { setPrompt(false); }}>
      <div className={styles.full}>
        <button type="button" onClick={() => { setPrompt(false); }}>Done</button>
        <p>{batch.prompt}</p>
      </div>
    </DialogShell>}
    {confirm && <ConfirmDialog open title="Delete permanently?"
      body="This deletes this picture from disk. You can’t undo this."
      confirmLabel="Delete" cancelLabel="Cancel" danger closeOnBackdrop={false} focusOnConfirm={archiveFocusAfterConfirm}
      onCancel={() => { setConfirm(false); }} onConfirm={() => { mutate(onArchivePermanentDelete); }} />}
  </div>;
}
