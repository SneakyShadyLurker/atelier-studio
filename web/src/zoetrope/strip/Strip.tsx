import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { useIsFetching } from '@tanstack/react-query';
import { historyKeys } from '../../api/history';
import type { Studio } from '../../app/useStudio';
import { FeedRetention } from '../../components/Canvas/FeedRetention';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useAtelierStore } from '../../store/atelier';
import { StripDriver } from './driver';
import { WINDOW_SIZE, windowStart } from './plan';
import { useStripInput } from './useStripInput';
import { DRAFT, OLDER, openingPicture, sameStrip, stripScope, useStripItems, type Picture, type StripContents } from './useStripItems';
import { useStripFollow } from './useStripFollow';
import { Slit, type MediaRetry } from './Slit';
import styles from './Strip.module.css';

function name(picture: Picture) {
  return 'Picture ' + String(picture.index + 1) + ' of ' + String(picture.batch.tiles.length) + ', ' + picture.batch.prompt.slice(0, 80);
}

export default function Strip({ studio }: { studio: Studio }) {
  const { batches, historyQuery: history, effectiveRatio, view, debouncedQ, reader, isFeedStale } = studio;
  const feed = useStripItems(batches, history.hasNextPage, effectiveRatio);
  const scope = stripScope(view, debouncedQ);
  const saved = useAtelierStore(state => state.stripAnchors.get(scope));
  if (history.isLoading) return <p role="status">Loading pictures</p>;
  if (!batches.length && history.isError) return <div role="status">
    <p>{studio.historyError}</p><button type="button" onClick={studio.onHistoryRetry}>Retry</button>
  </div>;
  const handoff = isFeedStale ? null : reader.peek(view, debouncedQ);
  const start = reader.atEnd(view, debouncedQ) ? feed.newest : openingPicture(feed, handoff, saved);
  return <Reader key={isFeedStale ? 'placeholder' : scope} studio={studio} scope={scope} feed={feed} start={start} />;
}

interface Props {
  studio: Studio;
  scope: string;
  feed: StripContents;
  start: string;
}

function Reader({ studio, scope, feed, start }: Props) {
  const {
    view, debouncedQ, isFeedStale, isViewPending, canvasHandleRef, reader, handleOpenTile,
    setComposerExpanded, onHistoryLoadMore, onHistoryRetry, historyQuery: history,
  } = studio;
  const live = !isFeedStale && !isViewPending;
  const reduced = useReducedMotion();
  const [opening] = useState(start);
  const [settled, setSettled] = useState(opening);
  const [retry, setRetry] = useState<MediaRetry | null>(null);
  const target = useRef<HTMLButtonElement>(null);
  const returnFocus = useCallback(() => { target.current?.focus({ preventScroll: true }); }, []);
  const [moving, setMoving] = useState(false);
  const [nearStart, setNearStart] = useState(false);
  const [mounted, setMounted] = useState(() => {
    const first = windowStart(feed.items.findIndex(item => item.tileId === opening), feed.items.length);
    return feed.items.slice(first, first + WINDOW_SIZE);
  });
  const [driver] = useState(() => new StripDriver(feed.items, { width: 1, height: 1, touch: false }, opening, {
    nearStart: setNearStart,
    window: (_start, _end, items) => { setMounted(current => sameStrip(current, items) ? current : items.slice()); },
    settled: id => {
      setSettled(id);
      setMoving(false);
    },
  }));
  const shown = useRef(feed.items);
  const atEndRef = useRef(false);
  const picture = feed.pictures.get(settled);
  const atEnd = live && !moving && (settled === feed.newest || settled === DRAFT);

  const begin = useCallback(() => {
    atEndRef.current = false;
    setMoving(true);
  }, []);
  const move = useCallback((id: string) => {
    const from = feed.items.findIndex(item => item.tileId === driver.position?.tileId);
    const to = feed.items.findIndex(item => item.tileId === id);
    if (to < 0) return;
    begin();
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
        handleOpenTile(current.batch, current.tile);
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
      const older = driver.position?.tileId === OLDER ? previous[1] : undefined;
      driver.replace(feed.items);
      // A load with the paging cell in front advances just one picture,
      // never all the way to the start of the newly loaded page.
      if (older) {
        const i = feed.items.findIndex(item => item.tileId === older.tileId);
        const adjacent = feed.items[i - 1];
        if (adjacent && !adjacent.boundary) driver.jump(adjacent.tileId);
      }
    }
  }, [driver, feed]);
  const stopFollowing = useStripFollow(feed, live, move);
  const manual = useCallback(() => {
    begin();
    stopFollowing();
  }, [begin, stopFollowing]);
  const { stage, gestures, onKeyDown } = useStripInput({
    driver, enabled: live && !studio.mainInert && !studio.feedInert, manual, move, open,
  });

  useLayoutEffect(() => {
    const node = stage.current;
    if (!node) return;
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
      driver.stop();
    };
  }, [driver, stage, opening]);
  useLayoutEffect(() => { driver.paint(); });
  useLayoutEffect(() => {
    if (live) reader.take(view, debouncedQ);
  }, [live, reader, view, debouncedQ]);
  useLayoutEffect(() => {
    atEndRef.current = atEnd && driver.atRest;
    if (live && driver.atRest && settled !== OLDER) useAtelierStore.getState().rememberStrip(scope, settled);
  }, [atEnd, driver, live, settled, scope]);
  useImperativeHandle(canvasHandleRef, () => ({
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
  }), [live, driver, feed, view, debouncedQ, move, stopFollowing]);

  // fetchNextPage shares a query with background refresh. Revisit the
  // request once that read finishes. A prepend can move the same picture
  // away from the boundary before React has committed the new window.
  const fetching = useIsFetching({ queryKey: historyKeys.scoped(view, debouncedQ), exact: true });
  useEffect(() => {
    if (live && nearStart && driver.nearStart && !fetching && history.hasNextPage && !history.isFetchingNextPage && !history.isFetchNextPageError) {
      onHistoryLoadMore();
    }
  }, [live, nearStart, driver, fetching, history.hasNextPage, history.isFetchingNextPage, history.isFetchNextPageError, onHistoryLoadMore]);
  const [lastSeen, setLastSeen] = useState(feed.newest);
  const atNewestBatch = picture && picture.batch.id === feed.pictures.get(feed.newest)?.batch.id;
  if (!moving && (atEnd || atNewestBatch || !feed.pictures.has(lastSeen)) && lastSeen !== feed.newest) {
    setLastSeen(feed.newest);
  }
  const unseen = lastSeen !== feed.newest;
  const farBack = !feed.items.slice(-14).some(item => item.tileId === settled);
  const newer = !atEnd && !moving && feed.newest !== DRAFT && (unseen || farBack);
  const verb = retry?.id === settled ? 'Retry loading ' : picture?.tile.status === 'done' ? 'Open '
    : picture?.tile.status === 'failed' ? 'Failed ' : 'Generating ';
  const label = picture ? verb + name(picture) : settled === DRAFT ? 'New picture'
    : history.isFetchNextPageError ? 'Retry older pictures' : 'Loading older pictures';
  return <section className={styles.page} data-testid="canvas-scroller" aria-label="Pictures" inert={!live || undefined}>
    <div ref={stage} className={styles.strip} data-strip="" data-rest={moving ? undefined : settled} {...gestures}>
      <button ref={target} type="button" className={styles.target} aria-label={label}
        onKeyDown={onKeyDown} onClick={() => { open(settled); }} />
      {mounted.map(item => {
        const rendered = feed.pictures.get(item.tileId);
        return <Slit key={item.tileId} driver={driver} item={item} picture={rendered}
          front={live && !moving && item.tileId === settled} pagingError={history.isFetchNextPageError}
          moving={moving || !live} onRetry={setRetry} onAction={studio.handleTileAction} returnFocus={returnFocus}
          isVideo={rendered?.tile.status === 'loading' && studio.modelById.get(rendered.batch.modelId)?.outputsVideo === true} />;
      })}
    </div>
    <div role="status" className="srOnly">{picture && <span key={picture.batch.id}>{picture.batch.prompt.slice(0, 80)}</span>}</div>
    <div className={styles.actions}>
      {history.isFetchNextPageError
        ? <button type="button" onClick={onHistoryLoadMore}>Retry older pictures</button>
        : history.isError
          ? <p role="status">{studio.historyError}<button type="button" onClick={onHistoryRetry}>Retry</button></p>
          : newer && <button type="button" aria-label={unseen ? 'Newer pictures' : 'Newest'} onClick={() => {
              stopFollowing();
              returnFocus();
              move(feed.newest);
            }}>{unseen ? <>Newer<span> pictures</span></> : 'Newest'}</button>}
    </div>
    {live && <FeedRetention view={view} q={debouncedQ} atEnd={atEnd} atEndRef={atEndRef} />}
  </section>;
}
