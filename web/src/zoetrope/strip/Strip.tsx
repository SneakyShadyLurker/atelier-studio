import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useIsFetching } from '@tanstack/react-query';
import { archiveKeys } from '../../api/archive';
import { ArchiveDesk } from '../archive/ArchiveDesk';
import { historyKeys } from '../../api/history';
import type { Studio } from '../../app/useStudio';
import { setSun } from '../scene/sun';
import { I } from '../../components/icons/I';
import { useArchiveUndoReach } from './useArchiveUndoReach';
import { useHasDraft } from './EmptyFrame';
import { EmptyMessage, HistoryError } from './SearchState';
import { Desk } from '../desk/Desk';
import { deskSource, type DeskEvent, type DeskSource } from '../desk/deskSource';
import { failureInfo } from '../../components/tile/FailedTile';
import { FeedRetention } from '../../components/Canvas/FeedRetention';
import { getDoneTiles } from '../../hooks/lightboxNav';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { scopeTitle } from '../../lib/viewChrome';
import { MAX_REF_IMAGES_FALLBACK, useAtelierStore } from '../../store/atelier';
import { useAttachRefImages } from '../../hooks/useAttachRefImages';
import { StripDriver } from './driver';
import { WINDOW_SIZE, windowStart, type StripItem } from './plan';
import { useStripInput } from './useStripInput';
import { DRAFT, OLDER, adjacentPosters, openingPicture, pictureName, sameStrip, stripScope, useStripItems, type StripContents } from './useStripItems';
import { stopFollowing, useStripFollow } from './useStripFollow';
import { createDownloadSignal } from './downloads';
import { preparePosters } from './posters';
import { Slit, type MediaRetry } from './Slit';
import { FrontActions } from './FrontActions';
import { FrontLight } from './FrontLight';
import styles from './Strip.module.css';

export default function Strip({ studio }: { studio: Studio }) {
  const { batches, historyQuery: history, effectiveRatio, view, debouncedQ, reader, isFeedStale } = studio;
  const offline = history.isPaused && !batches.length;
  const feed = useStripItems(batches, history.hasNextPage, effectiveRatio);
  const scope = stripScope(view, debouncedQ);
  const replayFocusRef = useRef<string | null>(null);
  const [source, setSource] = useState<DeskSource>('front');
  const intent = useCallback((event: DeskEvent) => { setSource(current => deskSource(current, event)); }, []);
  // Keep the last confirmed picture during a search. Never promote a
  // placeholder to an anchor or let a search overwrite the unfiltered one.
  const base = stripScope(view, '');
  const [previous, setPrevious] = useState({ scope, base, carry: undefined as string | undefined });
  const saved = useAtelierStore(state => state.stripAnchors.get(scope));
  const prior = useAtelierStore(state => state.stripAnchors.get(previous.scope));
  const pending = offline || history.isLoading || (saved === undefined && history.refreshingEmpty) || (!batches.length && history.isError);
  if (!isFeedStale && !pending && previous.scope !== scope) {
    const carry = debouncedQ.trim() && prior && previous.base === base && feed.pictures.has(prior) ? prior : undefined;
    setPrevious({ scope, base, carry });
  } else if (previous.carry && previous.carry === prior) {
    // The destination has recorded its own position. From here on a
    // return to this search must use its last step, even after a failed read.
    setPrevious({ ...previous, carry: undefined });
  }
  const handoff = isFeedStale ? null : reader.peek(view, debouncedQ);
  const position = isFeedStale ? prior : previous.carry ?? saved;
  const start = !isFeedStale && reader.atEnd(view, debouncedQ) ? feed.newest : openingPicture(feed, handoff, position);
  return <Reader studio={studio} scope={scope} feed={feed} start={pending ? null : start} offline={offline} replayFocusRef={replayFocusRef} source={source} intent={intent} />;
}

interface Props {
  studio: Studio;
  scope: string;
  feed: StripContents;
  start: string | null;
  replayFocusRef: React.RefObject<string | null>;
  source: DeskSource;
  intent: (event: DeskEvent) => void;
  archiveTime?: number;
  offline?: boolean;
}

function openingWindow(feed: StripContents, opening: string) {
  const first = windowStart(feed.items.findIndex(item => item.tileId === opening), feed.items.length);
  return feed.items.slice(first, first + WINDOW_SIZE);
}

export function Reader({ studio, scope, feed, replayFocusRef, start, source, intent, archiveTime, offline = false }: Props) {
  const {
    view, debouncedQ, isFeedStale, isViewPending, canvasHandleRef, reader, handleOpenTile,
    setComposerExpanded,
  } = studio;
  const archive = archiveTime !== undefined;
  const history = archive ? studio.archiveQuery : studio.historyQuery;
  const onHistoryLoadMore = archive ? studio.onArchiveLoadMore : studio.onHistoryLoadMore;
  const onHistoryRetry = archive ? studio.onArchiveRetry : studio.onHistoryRetry;
  const live = !isFeedStale && !isViewPending;
  const reduced = useReducedMotion();
  // Keep the draft and controls mounted through loading, failure and retry.
  // Wait for the first real page before consuming a handoff or saving an anchor.
  const [initial, setInitial] = useState(start);
  const opening = initial ?? DRAFT;
  const [settled, setSettled] = useState(opening);
  const [retry, setRetry] = useState<MediaRetry | null>(null);
  const target = useRef<HTMLButtonElement>(null);
  useArchiveUndoReach(target, live && !archive);
  const returnFocus = useCallback(() => { target.current?.focus({ preventScroll: true }); }, []);
  // A replay can change both scope and search. Only the live destination
  // can transfer keyboard focus from a picture that has left the strip.
  useLayoutEffect(() => {
    if (!live || replayFocusRef.current !== scope) return;
    replayFocusRef.current = null;
    if (document.activeElement === document.body && (archive || useAtelierStore.getState().followingSubmissions)) returnFocus();
  }, [archive, live, replayFocusRef, scope, returnFocus]);
  const [moving, setMoving] = useState(false);
  const [nearStart, setNearStart] = useState(false);
  const [lastSeen, setLastSeen] = useState(feed.newest);
  const [mounted, setMounted] = useState(() => openingWindow(feed, opening));
  // Only the pictures change ownership on a scope switch. A late writer
  // can clear the search while the next sentence is still being composed.
  const key = isFeedStale ? 'placeholder' : scope;
  const lightRef = useRef<HTMLDivElement>(null);
  function openScope() {
    const downloads = createDownloadSignal();
    const driver = new StripDriver(feed.items, { width: 1, height: 1, touch: false }, start ?? DRAFT, {
      nearStart: setNearStart,
      window: (_start, _end, items) => { setMounted(current => sameStrip(current, items) ? current : items.slice()); },
      settled: id => {
        setSettled(id);
        downloads.set(false);
        setMoving(false);
      },
    });
    return { key, driver, downloads, items: feed.items };
  }
  const [reading, setReading] = useState(openScope);
  if (reading.key !== key) {
    setReading(openScope());
    setInitial(start);
    setSettled(start ?? DRAFT);
    setMounted(openingWindow(feed, start ?? DRAFT));
    setRetry(null);
    setMoving(false);
    setNearStart(false);
    setLastSeen(feed.newest);
  } else if (initial === null && start !== null) setInitial(start);
  const { driver, downloads } = reading;
  const shown = useRef(feed.items);
  const lastRemoved = useRef<string | null>(null);
  const restore = useRef<string | null>(null);
  const atEndRef = useRef(false);
  useLayoutEffect(() => {
    shown.current = reading.items;
    lastRemoved.current = restore.current = null;
  }, [reading]);
  const picture = feed.pictures.get(settled);
  const atEnd = live && !moving && (settled === feed.newest || settled === DRAFT);

  const begin = useCallback(() => {
    // A followed arrival can replace the focused row even without a
    // motion frame. Transfer focus before the row goes inert or unmounts.
    if (document.activeElement?.closest('[data-archive-desk], [data-desk-batch][data-source="front"], [data-strip] [data-tile]')) returnFocus();
    atEndRef.current = false;
    downloads.set(true);
    setMoving(true);
  }, [downloads, returnFocus]);
  const move = useCallback((id: string, beginMove: () => void = begin) => {
    const from = feed.items.findIndex(item => item.tileId === driver.position?.tileId);
    const to = feed.items.findIndex(item => item.tileId === id);
    if (to < 0) return;
    beginMove();
    if (reduced || Math.abs(to - from) > 12) driver.jump(id);
    else driver.seek(id);
  }, [feed, driver, reduced, begin]);

  const open = (id: string) => {
    if (!live || !driver.atRest || driver.position?.tileId !== id) return;
    if (id === OLDER && history.isFetchNextPageError) onHistoryLoadMore();
    else if (retry?.id === id) retry.retry();
    else if (id === DRAFT) setComposerExpanded(true);
    else {
      const current = feed.pictures.get(id);
      if (current?.tile.status === 'done') {
        returnFocus();
        if (archive) studio.onArchiveOpenTile({ batchId: current.batch.id, id: current.tile.id });
        else handleOpenTile(current.batch, current.tile);
      }
    }
  };

  useLayoutEffect(() => {
    driver.setReducedMotion(reduced);
  }, [driver, reduced]);
  useLayoutEffect(() => {
    if (!sameStrip(shown.current, feed.items)) {
      const previous = shown.current;
      shown.current = feed.items;
      const before = driver.position?.tileId;
      const older = before === OLDER ? previous[1] : undefined;
      if (before && before !== OLDER && before !== DRAFT && !feed.pictures.has(before)) {
        lastRemoved.current = before;
        if (document.activeElement === document.body) returnFocus();
      }
      driver.replace(feed.items);
      // A load with the paging cell in front advances just one picture,
      // never all the way to the start of the newly loaded page.
      if (older) {
        const i = feed.items.findIndex(item => item.tileId === older.tileId);
        const adjacent = feed.items[i - 1];
        if (adjacent && !adjacent.boundary) driver.jump(adjacent.tileId);
      }
    }
  }, [driver, feed, returnFocus]);
  const { lightbox, visibleLightboxBatch } = studio;
  // The restore can finish before a deferred history re-read. Wait for
  // the actual row, including when it lies outside the mounted window.
  const focusRestored = useCallback(() => {
    const id = restore.current;
    if (!live || !id || !feed.pictures.has(id)) return;
    restore.current = null;
    stopFollowing();
    driver.jump(id);
    returnFocus();
  }, [live, feed, driver, returnFocus]);
  useLayoutEffect(focusRestored, [focusRestored]);
  const visitDraft = useCallback(() => {
    stopFollowing();
    restore.current = null;
    if (driver.position?.tileId !== DRAFT || !driver.atRest) move(DRAFT);
  }, [driver, move]);
  const manual = useCallback(() => {
    intent('manual');
    restore.current = null;
    begin();
    stopFollowing();
  }, [begin, intent]);
  const { stage, gestures, onKeyDown } = useStripInput({
    driver, enabled: live && !studio.mainInert && !studio.feedInert, manual, move, open, returnFocus,
  });

  useLayoutEffect(() => {
    const node = stage.current;
    if (!node) return;
    driver.watchFront(({ x, width, height }) => {
      const style = lightRef.current?.style;
      if (!style) return;
      style.setProperty('--stage-left', String(node.offsetLeft) + 'px');
      style.setProperty('--stage-top', String(node.offsetTop) + 'px');
      style.setProperty('--front-x', String(node.offsetLeft + x) + 'px');
      style.setProperty('--front-w', String(width) + 'px');
      style.setProperty('--front-h', String(height) + 'px');
      style.setProperty('--front-bottom', String(node.offsetTop + node.clientHeight) + 'px');
    });
    const touch = matchMedia('(hover: none), (any-pointer: coarse)');
    const resize = () => { driver.resize({ width: node.clientWidth, height: node.clientHeight, touch: touch.matches }); };
    resize();
    driver.jump(opening);
    const observer = new ResizeObserver(resize);
    observer.observe(node);
    touch.addEventListener('change', resize);
    return () => {
      touch.removeEventListener('change', resize);
      observer.disconnect();
      driver.watchFront(null);
      driver.stop();
    };
  }, [driver, stage, opening]);
  useStripFollow(feed, scope, !archive && live && !visibleLightboxBatch, move);
  // The viewer steps within its finished siblings. Park the strip under
  // it, including the first surviving picture after an in-viewer archive.
  useLayoutEffect(() => {
    if (!live || !lightbox || lightbox.masterSequenceId) return;
    const ready = getDoneTiles(visibleLightboxBatch);
    const id = (ready.find(tile => tile.id === lightbox.tileId) ?? ready[0])?.id;
    if (!id || !feed.pictures.has(id)) return;
    stopFollowing();
    if (driver.position?.tileId !== id || !driver.atRest) driver.jump(id);
  }, [live, lightbox, visibleLightboxBatch, feed, driver]);
  useLayoutEffect(() => { driver.paint(); });
  // Even a local blob takes a turn to load. Prepare the two adjacent edges
  // while moving so an arriving group can paint on its first frame. Leave
  // decoding to the mounted slits and release the old edges on every shift.
  useEffect(() => {
    if (!live || !moving) return;
    return preparePosters(adjacentPosters(feed, mounted));
  }, [live, moving, feed, mounted]);
  // The beam stands where the sun stood when the front picture was made.
  const madeAt = picture?.batch.createdAt;
  useLayoutEffect(() => {
    if (live && !moving) setSun(madeAt);
  }, [live, moving, madeAt]);
  useLayoutEffect(() => {
    if (!archive && live && initial !== null) reader.take(view, debouncedQ);
  }, [archive, live, reader, view, debouncedQ, initial]);
  useLayoutEffect(() => {
    atEndRef.current = atEnd && driver.atRest;
    if (live && initial !== null && driver.atRest && driver.position?.tileId === settled && settled !== OLDER) {
      useAtelierStore.getState().rememberStrip(scope, settled);
    }
  }, [atEnd, driver, live, settled, scope, initial]);
  useImperativeHandle(canvasHandleRef, () => ({
    focusRestored(ids) {
      const removed = lastRemoved.current;
      const id = removed && ids.includes(removed) ? removed : ids[0];
      if (!live || !id) return false;
      restore.current = id;
      focusRestored();
      return true;
    },
    readPosition() {
      const id = driver.position?.tileId;
      if (id === feed.newest) return null;
      const current = live && id && feed.pictures.get(id);
      return current ? { view, q: debouncedQ, batchId: current.batch.id, tileId: current.tile.id, top: 0 } : null;
    },
    scrollToBatch(id) {
      const target = feed.firstInBatch.get(id);
      if (!live || !target) return false;
      stopFollowing();
      move(target);
      return true;
    },
  }), [live, driver, feed, view, debouncedQ, move, focusRestored]);

  // fetchNextPage shares a query with background refresh. Revisit the
  // request once that read finishes. A prepend can move the same picture
  // away from the boundary before React has committed the new window.
  const fetching = useIsFetching({ queryKey: view.kind === 'archive' ? archiveKeys.scoped(view.scope) : historyKeys.scoped(view, debouncedQ), exact: true });
  useEffect(() => {
    if (live && nearStart && driver.nearStart && !fetching && history.hasNextPage && !history.isFetchingNextPage && !history.isFetchNextPageError) {
      onHistoryLoadMore();
    }
  }, [live, nearStart, driver, fetching, history.hasNextPage, history.isFetchingNextPage, history.isFetchNextPageError, onHistoryLoadMore]);
  const atNewestBatch = picture && picture.batch.id === feed.pictures.get(feed.newest)?.batch.id;
  if (reading.key === key && !moving && (atEnd || atNewestBatch || !feed.pictures.has(lastSeen)) && lastSeen !== feed.newest) {
    setLastSeen(feed.newest);
  }
  const unseen = lastSeen !== feed.newest;
  const farBack = !feed.items.slice(-14).some(item => item.tileId === settled);
  const newer = !atEnd && !moving && feed.newest !== DRAFT && (unseen || farBack);
  const hasDraft = useHasDraft();
  const verb = retry?.id === settled ? 'Retry loading ' : picture?.tile.status === 'done' ? 'Open '
    : picture?.tile.status === 'failed' ? 'Failed ' : 'Generating ';
  const label = picture ? verb + pictureName(picture) : settled === DRAFT ? hasDraft ? 'Draft picture' : 'New picture'
    : history.isFetchNextPageError ? 'Retry older pictures' : 'Loading older pictures';
  // Keep the side pictures intact when a gesture starts and ends. Only
  // the resting picture and any loading indicators change at release.
  const uploadStill = useRef<((files: readonly File[]) => Promise<void>) | null>(null);
  const attach = useAttachRefImages();
  const attachDraft = useCallback((files: readonly File[]) => {
    stopFollowing();
    intent('attach');
    move(DRAFT);
    // The empty frame belongs to the draft even when another picture is in front.
    const model = studio.effectiveModel;
    if (model?.supportsI2V) void uploadStill.current?.(files);
    else void attach(files, {
      mode: 'append', capacity: model?.maxRefImages ?? MAX_REF_IMAGES_FALLBACK, maxRefBytesPerBatch: model?.maxRefBytesPerBatch,
    });
  }, [intent, move, studio.effectiveModel, attach]);
  const renderSlit = useCallback((item: StripItem, front: boolean, paused: boolean) => {
    const rendered = feed.pictures.get(item.tileId);
    // A stream rebuilds the strip index, but unchanged batches retain identity.
    // Pass the batch and slot separately so a neighbor can skip that update.
    return <Slit key={item.tileId} driver={driver} downloads={live ? downloads : true} id={item.tileId}
      boundary={item.boundary} batch={rendered?.batch} index={rendered?.index ?? -1} archiveTime={archiveTime}
      hasDraft={item.boundary === 'draft' && hasDraft} showDraft={item.boundary === 'draft' ? attachDraft : undefined}
      front={front} pagingError={item.boundary === 'older' && history.isFetchNextPageError}
      moving={rendered?.tile.status === 'loading' && paused} onRetry={setRetry} onAction={studio.handleTileAction} returnFocus={returnFocus}
      isVideo={rendered?.tile.status === 'loading' && studio.modelById.get(rendered.batch.modelId)?.outputsVideo === true} />;
  }, [feed.pictures, driver, downloads, live, history.isFetchNextPageError, studio.handleTileAction, returnFocus, studio.modelById,
    hasDraft, attachDraft, archiveTime]);
  const sides = useMemo(() => mounted.map(item => renderSlit(item, false, true)), [mounted, renderSlit]);
  const slits = !live || moving ? sides : mounted.map((item, index) =>
    item.tileId === settled || feed.pictures.get(item.tileId)?.tile.status === 'loading'
      ? renderSlit(item, item.tileId === settled, false) : sides[index]);
  const actions = !archive && live && !moving && picture?.tile.status === 'done' &&
    <FrontActions key={settled} driver={driver} studio={studio} tile={picture.tile}
      batch={picture.batch} index={picture.index} open={open} returnFocus={returnFocus} />;
  // The strip's own keyboard stop already steps with the arrow keys.
  const step = (by: number) => {
    manual();
    driver.step(by);
  };
  const navigation = (
      <div className={styles.actions} inert={!live || undefined}>
        {!archive && feed.pictures.size > 1 && <div className={styles.steps}>
          <button type="button" tabIndex={-1} aria-label="Previous picture" onClick={() => { step(-1); }}><I.chevronLeft /></button>
          <button type="button" tabIndex={-1} aria-label="Next picture" onClick={() => { step(1); }}><I.chevronRight /></button>
        </div>}
        {offline ? null : !archive && start === null && !history.isError ? <p role="status">Loading pictures</p> : history.isFetchNextPageError
          ? <button type="button" aria-label="Retry older pictures" onClick={() => { returnFocus(); onHistoryLoadMore(); }}>Retry<span> older pictures</span></button>
          : history.isError
            ? archive ? <p role="status">{studio.archiveError}<button type="button" onClick={() => { returnFocus(); onHistoryRetry(); }}>Retry</button></p>
              : feed.pictures.size > 0 && <HistoryError studio={studio} returnFocus={returnFocus} />
            : newer && <button type="button" data-newer="" aria-label={unseen ? 'Newer pictures' : 'Newest'} onClick={() => {
                intent('manual');
                stopFollowing();
                returnFocus();
                move(feed.newest);
              }}>{unseen ? <>Newer<span> pictures</span></> : 'Newest'}</button>}
      </div>
  );
  return <section className={styles.page} data-archive={archive || undefined} data-testid="canvas-scroller" aria-label="Pictures" inert={(!live && (archive || source !== 'draft')) || undefined}
    onClick={event => {
      if (event.detail !== 0) return;
      const state = useAtelierStore.getState();
      if (!state.followingSubmissions) return;
      const next = stripScope(state.view, state.q);
      // React also delivers the Review dialog's Generate again here.
      // Its button lives in a portal, outside the strip's DOM subtree.
      if (next !== scope) replayFocusRef.current = next;
      else if (event.target instanceof Element) {
        // A fast response can replace More during the dialog's exit.
        // Leave any successful native focus restore or manual move intact.
        event.target.closest('dialog')?.addEventListener('close', () => {
          if (document.activeElement === document.body && useAtelierStore.getState().followingSubmissions) returnFocus();
        }, { once: true });
      }
    }}>
    {!archive && <h2 className="srOnly">{scopeTitle(view, studio.collectionsQuery.data?.items ?? [])}</h2>}
    <FrontLight place={lightRef} tile={live && picture?.tile.status === 'done' ? picture.tile : undefined} moving={moving} />
    <div ref={stage} inert={!live || undefined} className={styles.strip} data-strip="" data-rest={moving ? undefined : settled} {...gestures}>
      <button ref={target} data-strip-target="" type="button" className={styles.target} aria-label={label}
        aria-describedby={actions ? 'picture-keys' : undefined}
        onFocus={event => { if (event.currentTarget.matches(':focus-visible')) stage.current?.removeAttribute('data-touch'); }}
        onKeyDown={onKeyDown} onClick={() => { open(settled); }} />
      {actions}
      {slits}
    </div>
    <div role="status" className="srOnly" aria-atomic="true">{live && !moving && picture &&
      <span key={picture.tile.id}>{pictureName(picture)}</span>}</div>
    {offline ? <p role="status" className={styles.notice}>You're offline. Pictures will load when you're back.</p>
      : !archive && live && (start !== null || history.isError) && !feed.pictures.size && !history.hasNextPage &&
        <EmptyMessage studio={studio} returnFocus={returnFocus} />}
    {picture?.tile.status === 'failed' && <p className={styles.reason}>{failureInfo(picture.tile).message}</p>}
    {archiveTime !== undefined
      ? <ArchiveDesk key={settled} studio={studio} now={archiveTime} picture={picture} moving={moving}
          returnFocus={returnFocus}>{navigation}</ArchiveDesk>
      : <Desk studio={studio} uploadStill={uploadStill} visitDraft={visitDraft} picture={live || source === 'front' ? picture : undefined} source={source} intent={intent} moving={moving}
      first={!history.hasNextPage && picture?.batch.id === studio.batches[0]?.id} returnFocus={returnFocus}>
      {navigation}
    </Desk>}
    {!archive && live && <FeedRetention view={view} q={debouncedQ} atEnd={atEnd} atEndRef={atEndRef} />}
  </section>;
}
