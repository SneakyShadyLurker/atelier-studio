import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import type { Studio } from '../../app/useStudio';
import ConfirmDialog from '../../components/ConfirmDialog';
import { I } from '../../components/icons/I';
import type { LibraryRow } from '../../components/Sidebar/rows';
import { StateView } from '../../components/StateView';
import { isImeComposing } from '../../lib/ime';
import { useClearingScopes } from '../../hooks/useClearAll';
import { useCollectionRows } from '../../hooks/useCollectionRows';
import { APP_VIEW_COLLECTIONS, appViewEquals, useAtelierStore } from '../../store/atelier';
import { MenuSheet, type Choice } from '../MenuSheet';
import { stopFollowing } from '../strip/useStripFollow';
import { Pictures } from './Pictures';
import styles from './index.module.css';

type Rows = ReturnType<typeof useCollectionRows>;

interface RowProps {
  studio: Studio;
  row: LibraryRow;
  index: number;
  list: Rows;
  busy: boolean;
  canArchive: boolean;
}

function Row({ studio, row, index, list, busy, canArchive }: RowProps) {
  const title = useRef<HTMLButtonElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const { inlineContext, collectionReorder, inputRef, inlineEdit, registerTitle, registerRow } = list;
  const collection = row.kind === 'collection' ? row.collection : null;
  const name = row.kind === 'collection' ? row.collection.name : row.label;
  const editing = row.kind === 'new' ? inlineContext?.kind === 'creating'
    : inlineContext?.kind === 'renaming' && inlineContext.id === collection?.id;
  const cancel = useRef<HTMLButtonElement>(null);
  const returnToMore = useRef(false);
  useLayoutEffect(() => {
    if (!editing && returnToMore.current) {
      returnToMore.current = false;
      more.current?.focus();
    }
  }, [editing]);
  const cancelName = () => {
    returnToMore.current = !!collection;
    inlineEdit.cancel();
  };
  const count = row.kind === 'new' ? null : <span className={styles.count}>{row.count}<span className="srOnly">{row.count === 1 ? ' batch' : ' batches'}</span></span>;
  const archive = () => {
    const state = useAtelierStore.getState();
    if (state.view.kind !== 'collections' || state.q.trim() || row.kind === 'new' || !row.count || busy) return;
    const scope = row.view;
    if (scope.kind === 'collection' || scope.kind === 'unsorted') {
      studio.setClearTarget({ scope, name });
    }
  };
  const choices: Choice[] = [];
  if (collection && open) {
    const pos = list.collections.findIndex(item => item.id === collection.id);
    choices.push(
      { id: 'rename', label: 'Rename', select: () => { list.beginRename(collection, index); } },
      { id: 'up', label: 'Move up', disabled: pos <= 0, select: () => { list.moveCollection(collection.id, -1); } },
      { id: 'down', label: 'Move down', disabled: pos === list.collections.length - 1, select: () => { list.moveCollection(collection.id, 1); } },
    );
    if (canArchive) choices.push({ id: 'archive', label: 'Archive all', danger: true, select: archive });
    choices.push({ id: 'delete', label: 'Delete collection', danger: true, select: () => { list.setDeleteTarget(collection); } });
  }
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !busy && (document.activeElement === document.body || document.activeElement === more.current)) {
      title.current?.focus();
    }
    wasBusy.current = busy;
  }, [busy]);
  return <li className={styles.row} data-kind={row.kind}
    ref={node => {
      if (collection) registerRow(collection.id, node);
    }}
    aria-busy={busy}>
    {collection && !editing && <span className={styles.grip} aria-hidden="true"
      {...collectionReorder.pointerHandlers(collection.id)}><I.grip width={18} height={18} /></span>}
    {editing
      ? <>
        <input className={styles.input} ref={inputRef} aria-label="Collection name" maxLength={64}
          {...inlineEdit.inputProps} onBlur={event => {
            if (event.relatedTarget !== cancel.current) inlineEdit.inputProps.onBlur(event);
          }} />
        <div className={styles.actions}>
          {count}
          <button type="button" className={styles.cancel} ref={cancel}
            aria-label={collection ? 'Cancel rename' : 'Cancel new collection'}
            onMouseDown={event => { event.preventDefault(); }}
            onBlur={event => { if (event.relatedTarget !== inputRef.current) inlineEdit.commit(); }}
            onKeyDown={event => {
              if (event.key !== 'Escape' || isImeComposing(event)) return;
              event.preventDefault();
              cancelName();
            }}
            onClick={cancelName}>Cancel</button>
        </div>
      </>
      : <button className={styles.title} data-long={name.length > 16} type="button"
          ref={node => { title.current = node; registerTitle(index, node); }}
          {...(collection ? collectionReorder.keyboardHandlers(collection.id) : {})}
          onClick={() => {
            if (row.kind === 'new') list.beginCreate(index);
            else {
              stopFollowing();
              studio.selectView(row.view);
            }
          }}>
          <span>{name}</span>
        </button>}
    {row.kind !== 'new' && <>
      {row.count > 0 && <Pictures scope={row.view} name={name} open={picture => {
        stopFollowing();
        if (picture) studio.reader.save({
          view: row.view, q: '', batchId: picture.batch.id, tileId: picture.tile.id, top: 14,
        });
        studio.selectView(row.view);
      }} />}
      {!editing && <div className={styles.actions}>
        {count}
        {busy
          ? <span role="status">Archiving…</span>
          : collection
            ? <button type="button" className={styles.more} ref={more} aria-expanded={open}
                aria-label={'More for ' + name} aria-haspopup="menu" onClick={() => { setOpen(true); }}><I.more width={22} height={22} /></button>
            : row.kind === 'unsorted' && canArchive
              ? <button type="button" className={styles.more} onClick={archive}>Archive all</button>
              : null}
      </div>}
    </>}
    {open && collection && <MenuSheet label={name} anchorRef={more} sections={[{ key: 'collection', choices }]}
      close={() => { setOpen(false); }} />}
  </li>;
}

interface Props {
  studio: Studio;
  create: boolean;
  onStarted: () => void;
}

export default function Collections({ studio, create, onStarted }: Props) {
  const list = useCollectionRows(APP_VIEW_COLLECTIONS);
  const { collectionsQuery: query, rows, deleteTarget, setDeleteTarget } = list;
  const searching = useAtelierStore(state => state.q.trim().length > 0);
  const clearing = useClearingScopes();
  const afterDelete = useRef<{ id: string; index: number } | null>(null);
  const begin = useEffectEvent(() => {
    list.beginCreate(rows.length - 1);
    onStarted();
  });
  const ready = !!query.data;
  useEffect(() => {
    if (create && ready) begin();
  }, [create, ready]);
  const restore = useEffectEvent((index: number) => {
    list.focusRow(rows[index]?.kind === 'new' ? Math.max(0, index - 1) : index);
  });
  useEffect(() => {
    const target = afterDelete.current;
    if (target && !rows.some(row => row.kind === 'collection' && row.collection.id === target.id)) {
      afterDelete.current = null;
      restore(target.index);
    }
  }, [rows]);
  return <section className={styles.page} data-collections-page aria-labelledby="collections-heading">
    <h2 className="srOnly" id="collections-heading">Collections</h2>
    <div className="srOnly" role="status">{list.liveAnnouncement}</div>
    {!ready
      ? query.isError
        ? <StateView title="Collections unavailable" role="alert" glyph={<I.alert />}
            action={{ label: 'Retry', onClick: () => { void query.refetch(); } }} />
        : <StateView title="Loading collections…" role="status" />
      : <ul className={styles.rows}>
          {rows.map((row, index) => <Row key={row.kind === 'collection' ? 'collection:' + row.collection.id : row.kind}
            row={row} index={index} studio={studio} list={list}
            busy={row.kind !== 'new' && clearing.some(scope => appViewEquals(scope, row.view))}
            canArchive={!searching && (row.kind === 'unsorted' || row.kind === 'collection') && row.count > 0} />)}
          {list.dropIndicatorTop !== null &&
            <li aria-hidden="true" className={styles.drop} style={{ transform: `translateY(${list.dropIndicatorTop}px)` }} />}
        </ul>}
    {deleteTarget && <ConfirmDialog open danger closeOnBackdrop={false}
      title={`Delete “${deleteTarget.name}”?`} body="Batches will return to Unsorted."
      confirmLabel="Delete collection" cancelLabel="Cancel"
      onConfirm={() => {
        const id = deleteTarget.id;
        const index = rows.findIndex(row => row.kind === 'collection' && row.collection.id === id);
        setDeleteTarget(null);
        if (index < 0) return;
        afterDelete.current = { id, index };
        list.deleteCollection.mutate({ id }, { onError: () => { afterDelete.current = null; } });
      }}
      onCancel={() => { setDeleteTarget(null); }} />}
  </section>;
}
