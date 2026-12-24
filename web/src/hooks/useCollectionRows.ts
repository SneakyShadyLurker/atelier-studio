import type { Collection } from '@atelier/shared';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { appViewEquals, useAtelierStore, type AppView } from '../store/atelier';
import { buildLibraryRows, type LibraryRow } from '../components/Sidebar/rows';
import { runWhenReachable } from '../lib/focus';
import { describeError } from '../lib/errorCopy';
import { useCollections } from './useCollections';
import { useCreateCollection } from './useCreateCollection';
import { useDeleteCollection } from './useDeleteCollection';
import { useInlineEdit } from './useInlineEdit';
import { useRenameCollection } from './useRenameCollection';
import { useReorderCollections } from './useReorderCollections';
import { useRovingTabIndex } from './useRovingTabIndex';
import { useVerticalDragReorder } from './useVerticalDragReorder';

type InlineKind = 'creating' | 'renaming';
type InlineContext = { kind: 'creating' } | { kind: 'renaming'; id: string; name: string };

/** The rail and the full page share order, edits, announcements and mutations. */
export function useCollectionRows(view: AppView, searching = false) {
  const isArchive = view.kind === 'archive';
  const addToast = useAtelierStore((state) => state.addToast);
  const collectionsQuery = useCollections();
  const createCollection = useCreateCollection();
  const renameCollection = useRenameCollection();
  const deleteCollection = useDeleteCollection();
  const collectionsData = collectionsQuery.data;
  const collections = useMemo(() => collectionsData?.items ?? [], [collectionsData?.items]);
  const summary = useMemo(() => collectionsData?.summary ?? {
    totalCount: 0,
    pinnedCount: 0,
    unsortedCount: 0,
    archivedTotalCount: 0,
    archivedPinnedCount: 0,
    archivedUnsortedCount: 0,
  }, [collectionsData?.summary]);
  const [inlineContext, setInlineContext] = useState<InlineContext | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Collection | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const reorderCollections = useReorderCollections({
    onAnnounce: setLiveAnnouncement,
    onErrorToast: (message) => { addToast(message, 'error'); },
  });
  const inputRef = useRef<HTMLInputElement | null>(null);
  const restoreFocusIndex = useRef(0);
  const lastCountMap = useRef<Map<string, number>>(new Map());
  const collectionLiRefs = useRef<Map<string, HTMLLIElement | null>>(new Map());
  const inlineEdit = useInlineEdit<InlineKind>({
    commitOnBlur: true,
    onCommit: (kind, draft) => {
      const name = draft.trim();
      const context = inlineContext;
      setInlineContext(null);
      if (!name || context?.kind !== kind) {
        focusRow(restoreFocusIndex.current, true);
        return;
      }
      if (kind === 'creating') {
        createCollection.mutateAsync({ name })
          .then(() => {
            addToast('Collection created');
            focusRow(restoreFocusIndex.current, true);
          })
          .catch((mutationError: unknown) => {
            addToast(describeError(mutationError, "Couldn't save the collection."), 'error');
          });
        return;
      }
      if (context.kind === 'renaming') {
        if (name === context.name) {
          focusRow(restoreFocusIndex.current, true);
          return;
        }
        renameCollection.mutateAsync({ id: context.id, name })
          .then(() => {
            addToast('Collection renamed');
            focusRow(restoreFocusIndex.current, true);
          })
          .catch((mutationError: unknown) => {
            addToast(describeError(mutationError, "Couldn't save the collection."), 'error');
          });
      }
    },
    onCancel: () => {
      setInlineContext(null);
      focusRow(restoreFocusIndex.current, true);
    },
  });

  const rows = useMemo<readonly LibraryRow[]>(
    () => buildLibraryRows(collections, summary, isArchive),
    [collections, summary, isArchive],
  );

  const activeLibraryIndex = Math.max(0, rows.findIndex((row) => row.kind !== 'new' && appViewEquals(row.view, view)));
  const { rowRefs: railRefs, onKeyDown: onLibraryKeyDown } = useRovingTabIndex<HTMLButtonElement>(rows.length, activeLibraryIndex);

  // Full-page rows each have sibling actions. Keep their titles in the
  // ordinary tab order instead of roving through the compact rail.
  const titleRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const rowRefs = view.kind === 'collections' ? titleRefs : railRefs;

  useEffect(() => {
    if (inlineEdit.isActive) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [inlineEdit.isActive]);

  // Build the announcement-entry list outside the effect so identity-change
  // of `rows` alone doesn't fire the diff scan. The effect's diff is keyed
  // off `countSignature` (a string of `id|count` pairs) so it only runs when
  // a count actually changes. Each entry stores label/id/count for the live
  // announcement; the prior-render Map is held in `lastCountMap` ref and
  // queried with O(1) `.get` instead of repeated `.find` scans.
  const announceEntries = useMemo(
    () => rows
      .filter((row): row is Exclude<LibraryRow, { kind: 'new' }> => row.kind !== 'new')
      .map((row) => ({
        id: row.kind === 'collection' ? `collection:${row.collection.id}` : row.kind,
        label: row.kind === 'collection' ? row.collection.name : row.label,
        count: row.count,
      })),
    [rows],
  );
  const countSignature = useMemo(
    () => announceEntries.map((entry) => `${entry.id}|${entry.count}`).join(','),
    [announceEntries],
  );

  const getAnnounceEntries = useEffectEvent(() => announceEntries);
  useEffect(() => {
    const entries = getAnnounceEntries();
    const prior = lastCountMap.current;
    let changed: typeof entries[number] | undefined;
    for (const entry of entries) {
      const previous = prior.get(entry.id);
      if (previous !== undefined && previous !== entry.count) { changed = entry; break; }
    }
    if (!changed) {
      for (const entry of entries) {
        if (!prior.has(entry.id) && entry.count > 0) { changed = entry; break; }
      }
    }
    const nextMap = new Map<string, number>();
    for (const entry of entries) nextMap.set(entry.id, entry.count);
    lastCountMap.current = nextMap;
    if (!changed) return;
    const announced = changed;
    const handle = window.setTimeout(() => {
      setLiveAnnouncement(`${announced.label}, ${announced.count} ${announced.count === 1 ? 'batch' : 'batches'}`);
    }, 300);
    return () => { window.clearTimeout(handle); };
  }, [countSignature]);

  function focusRow(index: number, afterEdit = false) {
    // On Escape the input still occupies the title's slot. Resolve its
    // replacement after React has attached the button.
    if (afterEdit && view.kind === 'collections') {
      // WebKit can still report body in the blur microtask. Let native
      // traversal finish before supplying a fallback for a removed field.
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) rowRefs.current[index]?.focus();
      });
      return;
    }
    runWhenReachable(() => { rowRefs.current[index]?.focus(); });
  }

  const beginCreate = (index: number) => {
    restoreFocusIndex.current = index;
    setInlineContext({ kind: 'creating' });
    inlineEdit.begin('creating');
  };

  const beginRename = (collection: Collection, index: number) => {
    restoreFocusIndex.current = index;
    setInlineContext({ kind: 'renaming', id: collection.id, name: collection.name });
    inlineEdit.begin('renaming', collection.name);
  };

  const collectionIds = useMemo(() => collections.map((collection) => collection.id), [collections]);

  const reorderCollectionsMutate = reorderCollections.mutate;
  const onCollectionReorder = useCallback((next: string[], movedId: string) => {
    const moved = collections.find((collection) => collection.id === movedId);
    const position = next.indexOf(movedId) + 1;
    const total = next.length;
    // Per-mutation strings travel through vars so the hook-level onSuccess /
    // onError see them even on non-last mutations of a burst (mutate(vars,
    // perCallCallbacks) drops perCallCallbacks on every call except the latest).
    const announce = moved
      ? {
          success: `Moved ${moved.name} to position ${position} of ${total}`,
          revert: `Move of ${moved.name} reverted`,
        }
      : undefined;
    reorderCollectionsMutate({ orderedIds: next, ...(announce ? { announce } : {}) });
  }, [collections, reorderCollectionsMutate]);

  const collectionReorder = useVerticalDragReorder({
    ids: collectionIds,
    onReorder: onCollectionReorder,
    getRowElement: (id) => collectionLiRefs.current.get(id) ?? null,
    thresholdPx: 4,
    dropIndicator: true,
    allowKeyboard: true,
    disabled: isArchive || searching || inlineEdit.isActive,
    onAnnounce: setLiveAnnouncement,
  });

  const dropIndicatorTop = collectionReorder.dropIndicatorTop;

  function registerTitle(index: number, node: HTMLButtonElement | null) {
    rowRefs.current[index] = node;
  }

  function registerRow(id: string, node: HTMLLIElement | null) {
    if (node) collectionLiRefs.current.set(id, node);
    else collectionLiRefs.current.delete(id);
  }

  function moveCollection(id: string, delta: -1 | 1) {
    const source = collectionIds.indexOf(id);
    const target = source + delta;
    if (source < 0 || target < 0 || target >= collectionIds.length || inlineEdit.isActive || isArchive) return;
    const next = collectionIds.slice();
    next.splice(source, 1);
    next.splice(target, 0, id);
    onCollectionReorder(next, id);
  }

  return {
    collectionsQuery, collections, summary, rows, rowRefs, onLibraryKeyDown, deleteCollection,
    beginCreate, beginRename, deleteTarget, setDeleteTarget, inlineContext, inputRef, inlineEdit,
    liveAnnouncement, collectionLiRefs, collectionReorder, dropIndicatorTop, moveCollection, focusRow, registerTitle, registerRow,
  };
}
