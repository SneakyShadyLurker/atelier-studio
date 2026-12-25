import type { Batch, Collection, HistoryPage, Model } from '@atelier/shared';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { Ref, UIEvent } from 'react';
import { memo, useCallback, useDeferredValue, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, ViewTransition } from 'react';
import {
  APP_VIEW_ARCHIVE,
  APP_VIEW_PROMPTS,
  APP_VIEW_TEXT_MODELS,
  type AppView,
  appViewEquals,
  useAtelierStore,
} from '../../store/atelier';
import { FEED_VIRTUALIZER_ANCHORING, measureFeedScrollMargin, settleFeedScrollMargin, type FeedMarginState } from '../../lib/feedAnchor';
import { markBatchesSeen, useSeenBatches } from '../../lib/seenBatches';
import { fallbackVirtualRows, virtualizedHeight } from '../../lib/virtualWindow';
import { describeError } from '../../lib/errorCopy';
import { batchPromptLabel } from '../../lib/queueLabel';
import { scopeTitle } from '../../lib/viewChrome';
import type { Theme } from '../../hooks/useTheme';
import { useCachedThumb } from '../../hooks/useCachedMedia';
import { useCollections } from '../../hooks/useCollections';
import { useCreateCollection } from '../../hooks/useCreateCollection';
import { useDeleteCollection } from '../../hooks/useDeleteCollection';
import { useInlineEdit } from '../../hooks/useInlineEdit';
import { useIsPhone } from '../../hooks/useIsPhone';
import { useRenameCollection } from '../../hooks/useRenameCollection';
import { useReorderCollections } from '../../hooks/useReorderCollections';
import { useRovingTabIndex } from '../../hooks/useRovingTabIndex';
import { useTogglePin } from '../../hooks/useTogglePin';
import { useVerticalDragReorder } from '../../hooks/useVerticalDragReorder';
import { runWhenReachable } from '../../lib/focus';
import ConfirmDialog from '../ConfirmDialog';
import { InfiniteStatus, useStatusFootprint } from '../InfiniteStatus';
import { PrependPin } from '../PrependPin';
import { requestComposerYield } from '../Composer/composerYield';
import { Meta } from '../Meta';
import { StateView } from '../StateView';
import { I } from '../icons/I';
import { Mark } from '../icons/Mark';
import buttons from '../../styles/buttons.module.css';
import styles from './index.module.css';
import { buildLibraryRows, type LibraryRow } from './rows';

// A row with a two-line prompt, the common case: 2 × 12px × 1.35 prompt, 3px
// gap, 16px meta line, 20px padding, 2px border. Prepended rows render at
// their real height in the band above the reader, so an estimate that misses
// it pushes the reader by the difference
// (e2e/ui-polish "the last history page lands without moving the reader").
const SIDEBAR_ROW_HEIGHT = 73;
const SIDEBAR_FALLBACK_ROWS = 10;

interface SidebarProps {
  id?: string;
  dataOpen?: boolean;
  inertClosed?: boolean;
  collapsed?: boolean;
  onCollapse?: () => void;
  history: HistoryPage<Batch>;
  models: readonly Model[];
  activeBatchId: string | null;
  // Debounced search term matching the history query key. Live q below still
  // drives the visible search field; mutation hooks use this prop for cache
  // scoping so keystrokes don't retarget optimistic writes mid-debounce.
  historyQ: string;
  archivedCount: number;
  promptsEnabled?: boolean;
  /** The signed-in user administers text providers (`GET /api/text-providers` is not 404). */
  textModelsEnabled?: boolean;
  theme?: Theme;
  error?: string | null;
  historyReadOnly?: boolean;
  isFetchingNextPage?: boolean;
  isFetchNextPageError?: boolean;
  hasNextPage?: boolean;
  onSelect: (batchId: string) => void;
  // App-owned view-navigation transaction (transition wrap + phone drawer
  // close) — single source of truth, never re-rolled locally.
  onSelectView: (view: AppView) => void;
  onClear: () => void;
  onToggleTheme?: () => void;
  onRetry?: () => void;
  onLoadMore?: () => void;
  ref?: Ref<HTMLElement>;
}

type InlineState =
  | { kind: 'idle' }
  | { kind: 'searching' };

type InlineKind = 'creating' | 'renaming';
type InlineContext = { kind: 'creating' } | { kind: 'renaming'; id: string; name: string };

const IDLE: InlineState = { kind: 'idle' };

function collectionLabel(collections: readonly Collection[], view: AppView): string | null {
  if (view.kind === 'collection') return collections.find((collection) => collection.id === view.id)?.name ?? null;
  if (view.kind === 'archive' && view.scope.kind === 'collection') {
    const id = view.scope.id;
    return collections.find((collection) => collection.id === id)?.name ?? null;
  }
  return null;
}

function emptyCopy(view: AppView, collections: readonly Collection[], q: string, totalCount: number): string {
  if (q.trim()) return `No prompts match "${q.trim()}".`;
  if (view.kind === 'archive') {
    if (view.scope.kind === 'all') return 'Nothing archived yet.';
    if (view.scope.kind === 'pinned') return 'No archived batches were pinned.';
    if (view.scope.kind === 'unsorted') return 'No archived batches outside a collection.';
    const name = collectionLabel(collections, view);
    return name ? `No archived batches in ${name}.` : 'No archived batches in this collection.';
  }
  if (view.kind === 'pinned') return 'No pinned batches yet. Click the star on any generation to pin it.';
  if (view.kind === 'unsorted') {
    if (totalCount === 0) return 'Nothing here yet. Your generations will appear here.';
    return 'No unsorted batches.';
  }
  const name = collectionLabel(collections, view);
  if (name) return `No generations in ${name} yet. Move batches here from the Move menu.`;
  return 'Nothing here yet. Your generations will appear here.';
}





function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || target.isContentEditable;
}

function isInlineCancelTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.dataset.cancelInline === 'true';
}

function markThumbLoaded(image: HTMLImageElement | null): void {
  if (image?.complete && image.naturalWidth > 0) image.dataset.loaded = 'true';
}

function railScopeKey(view: AppView, q: string): string {
  switch (view.kind) {
    case 'collection':
      return `collection:${view.id}\0${q}`;
    case 'archive':
      return `archive:${view.scope.kind === 'collection' ? `collection:${view.scope.id}` : view.scope.kind}\0${q}`;
    case 'unsorted':
    case 'pinned':
    case 'prompts':
    case 'text-models':
      return `${view.kind}\0${q}`;
  }
}

interface SidebarFeedRowProps {
  batch: Batch;
  isActive: boolean;
  showThumbnail: boolean;
  /** Whether the batch was already seen; read once, at mount. */
  seen: boolean;
  readOnly: boolean;
  onSelect: (batchId: string) => void;
  onTogglePin: (batchId: string, pinned: boolean) => void;
}

// Memoized so an activeBatchId change (every selection / scroll-follow tick)
// re-renders only the two rows whose isActive flips — not the whole feed. The
// `onSelect`/`onTogglePin` callbacks are stabilized by the parent so the shallow
// prop compare holds.
const SidebarFeedRow = memo(function SidebarFeedRow({ batch, isActive, showThumbnail, seen, readOnly, onSelect, onTogglePin }: SidebarFeedRowProps) {
  // Entrance eligibility is fixed at mount: the rail's own mark re-renders the
  // row with seen=true, and flipping `data-seen` then would cut a playing
  // entrance short. A virtual remount of a seen row replays nothing.
  const [seenAtMount] = useState(seen);
  // Keep the rail's layout and scroll position while the phone drawer is
  // closed, without retaining media or decoding an offscreen original.
  const firstReady = showThumbnail ? batch.tiles.find((tile) => tile.status === 'done') : undefined;
  // The same thumbnail the feed tile shows, from the session media cache: the
  // rail and the feed share one download.
  const thumbSrc = useCachedThumb(firstReady?.thumbUrl, firstReady?.url);
  const pinLabel = batch.pinned ? 'Unpin batch' : 'Pin batch';
  return (
    <div className={styles.itemShell}>
      {/* The open button comes first in the DOM so keyboard/AT reach the
          primary "Open batch" action before the secondary pin star. The star
          is absolutely positioned (.itemStar), so visual placement (top-right)
          is unchanged by the source order. */}
      <button
        type="button"
        className={isActive ? `${styles.item} ${styles.itemActive} railActiveBar` : styles.item}
        aria-label={`Open batch: ${batchPromptLabel(batch).slice(0, 80)}`}
        // The batch the canvas was last pointed at (generate or rail
        // selection), not the batch in view.
        aria-current={isActive ? 'true' : undefined}
        data-tip={isActive ? 'Current batch' : undefined}
        data-seen={seenAtMount ? 'true' : undefined}
        disabled={readOnly}
        onClick={() => { onSelect(batch.id); }}
        onKeyDown={(event) => {
          if (isInteractiveTarget(event.target)) return;
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onSelect(batch.id);
          }
        }}
      >
        <div className={styles.thumb}>
          {!firstReady && <span className={batch.status === 'running' ? styles.thumbMaking : styles.thumbStill} aria-hidden="true" />}
          {firstReady?.status === 'done' && (
            <img
              src={thumbSrc}
              alt=""
              width={44}
              height={44}
              loading="lazy"
              decoding="async"
              // The thumb fades in once decoded (CSS on data-loaded); a cached
              // image is already complete when it mounts and shows at once.
              ref={markThumbLoaded}
              onLoad={(event) => { event.currentTarget.dataset.loaded = 'true'; }}
              onError={(event) => {
                if (event.currentTarget.getAttribute('src') !== firstReady.url) event.currentTarget.src = firstReady.url;
              }}
            />
          )}
        </div>
        <div className={styles.text}>
          <div className={styles.prompt}>{batchPromptLabel(batch)}</div>
          <Meta className={styles.meta} items={[`${String(batch.tiles.length)}×`, batch.ratio, batch.modelLabel]} />
        </div>
      </button>
      <button
        className={`${buttons.starBtn} ${styles.itemStar}`}
        type="button"
        aria-label={pinLabel}
        aria-pressed={batch.pinned}
        data-pinned={batch.pinned ? 'true' : 'false'}
        data-size="22"
        data-tip={pinLabel}
        data-tip-place="above-end"
        disabled={readOnly}
        onClick={(event) => {
          event.stopPropagation();
          onTogglePin(batch.id, !batch.pinned);
        }}
      >
        <I.star />
      </button>
    </div>
  );
});

interface SidebarFeedListProps {
  batches: readonly Batch[];
  activeBatchId: string | null;
  historyReadOnly: boolean;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  error: string | null;
  historyLabel: string;
  railState: { kind: 'error' | 'empty'; message: string } | null;
  railScope: string;
  showThumbnail: boolean;
  onSelect: (batchId: string) => void;
  onTogglePin: (batchId: string, pinned: boolean) => void;
  onRetry?: (() => void) | undefined;
  onLoadMore?: (() => void) | undefined;
}

// Isolates TanStack Virtual's scroll-frame re-renders from the rest of Sidebar
// (Library nav, search, collections, drag-reorder, footer) and lets React
// Compiler optimize the outer Sidebar component without a useVirtualizer bail-out.
const SidebarFeedList = memo(function SidebarFeedList({
  batches,
  activeBatchId,
  historyReadOnly,
  hasNextPage,
  isFetchingNextPage,
  isFetchNextPageError,
  error,
  historyLabel,
  railState,
  railScope,
  showThumbnail,
  onSelect,
  onTogglePin,
  onRetry,
  onLoadMore,
}: SidebarFeedListProps) {
  const feedRef = useRef<HTMLDivElement | null>(null);
  const virtualListRef = useRef<HTMLDivElement | null>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const marginStateRef = useRef<FeedMarginState>({ margin: null, owed: 0 });
  // The history status row's footprint, on the render it commits in.
  const statusFootprint = useStatusFootprint(hasNextPage);
  const getBatchKey = useCallback((index: number) => batches[index]?.id ?? index, [batches]);
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual is the shared virtualization primitive used by Canvas.
  const feedVirtualizer = useVirtualizer({
    count: batches.length,
    getScrollElement: () => feedRef.current,
    getItemKey: getBatchKey,
    estimateSize: () => SIDEBAR_ROW_HEIGHT,
    initialRect: { width: 248, height: 620 },
    overscan: 4,
    scrollMargin,
    // Same anchoring as the Canvas feed — the rail lists the same batches in
    // the same order, so the two must not disagree about whether the reader
    // moves. See lib/feedAnchor.
    ...FEED_VIRTUALIZER_ANCHORING,
  });
  const virtualRows = feedVirtualizer.getVirtualItems();
  const renderRows = virtualRows.length > 0
    ? virtualRows
    : fallbackVirtualRows(batches.length, SIDEBAR_FALLBACK_ROWS, () => SIDEBAR_ROW_HEIGHT, (index) => batches[index]?.id ?? index);
  const virtualHeight = virtualizedHeight(virtualRows.length > 0, feedVirtualizer.getTotalSize(), batches.length * SIDEBAR_ROW_HEIGHT);

  // The rail marks the batches it renders (Canvas marks its own window): a
  // row that scrolls out of the virtual window and back, or a drawer that
  // reopens, then remounts seen and replays no entrance.
  const seenBatchIds = useSeenBatches('rail');
  const renderedBatchIds = renderRows.flatMap((row) => {
    const id = batches[row.index]?.id;
    return id === undefined ? [] : [id];
  }).join('\0');
  useEffect(() => {
    if (renderedBatchIds === '') return;
    markBatchesSeen(renderedBatchIds.split('\0'), 'rail');
  }, [renderedBatchIds]);
  useLayoutEffect(() => {
    const scroller = feedRef.current;
    const list = virtualListRef.current;
    if (!scroller || !list) return;
    const measure = () => {
      setScrollMargin(measureFeedScrollMargin(scroller, list, marginStateRef.current, feedVirtualizer));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    const leading = list.previousElementSibling;
    if (leading) observer.observe(leading);
    return () => { observer.disconnect(); };
  }, [feedVirtualizer, batches.length, statusFootprint, hasNextPage, isFetchingNextPage, isFetchNextPageError, historyReadOnly, error]);
  const feedIsScrolling = feedVirtualizer.isScrolling;
  useLayoutEffect(() => {
    const scroller = feedRef.current;
    if (scroller && !feedIsScrolling) settleFeedScrollMargin(scroller, marginStateRef.current, feedVirtualizer);
  }, [feedVirtualizer, feedIsScrolling]);
  // Land the rail on its newest rows, as the Canvas does: both feeds read
  // oldest to newest, so resting at offset 0 opened on the oldest loaded page.
  // Once per scroller and scope (a managed view unmounts the scroller; a
  // scope or search change swaps the list), then re-asserted while the rows
  // and the status row above them measure.
  const railRowsLive = railState === null && batches.length > 0;
  const railLandedRef = useRef<{ scroller: HTMLElement; scope: string } | null>(null);
  const railLandingRef = useRef(false);
  useLayoutEffect(() => {
    const scroller = feedRef.current;
    if (!railRowsLive || !scroller) return;
    const landed = railLandedRef.current;
    if (landed?.scroller === scroller && landed.scope === railScope) return;
    railLandedRef.current = { scroller, scope: railScope };
    railLandingRef.current = true;
    feedVirtualizer.scrollToEnd();
  }, [railRowsLive, railScope, feedVirtualizer]);
  const railTotalSize = feedVirtualizer.getTotalSize();
  useEffect(() => {
    if (railLandingRef.current && railRowsLive) feedVirtualizer.scrollToEnd();
  }, [railTotalSize, scrollMargin, railRowsLive, feedVirtualizer]);
  // Collections that load after the history take room from the rail, which
  // keeps its offset and so leaves the end without a scroll event.
  useEffect(() => {
    const scroller = feedRef.current;
    if (!scroller || !railRowsLive || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (railLandingRef.current) feedVirtualizer.scrollToEnd();
    });
    observer.observe(scroller);
    return () => { observer.disconnect(); };
  }, [railRowsLive, feedVirtualizer]);
  // The landing ends with the reader's first gesture on the rail, and with
  // any scroll that leaves the end (a scrollbar drag, a script, a row brought
  // into view): from there the shared anchoring alone decides what moves.
  // Writing the current offset back stops the library's own reconciliation.
  const releaseRailLanding = useCallback(() => {
    const scroller = feedRef.current;
    if (!railLandingRef.current || !scroller) return;
    railLandingRef.current = false;
    feedVirtualizer.scrollToOffset(scroller.scrollTop);
  }, [feedVirtualizer]);
  const railTopRef = useRef(0);
  const onRailScroll = (event: UIEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    const scroller = event.currentTarget;
    const movedUp = scroller.scrollTop < railTopRef.current;
    railTopRef.current = scroller.scrollTop;
    if (!railLandingRef.current || !movedUp) return;
    // One row of slack, as on the Canvas: while rows measure, the library
    // shifts scrollTop before the new total commits. A list that only got
    // shorter has not moved up, and lands again (above).
    if (scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop > SIDEBAR_ROW_HEIGHT) releaseRailLanding();
  };

  return (
    <div
      ref={feedRef}
      className={styles.list}
      data-testid="sidebar-feed"
      data-zone="body"
      onScroll={onRailScroll}
      onWheel={releaseRailLanding}
      onTouchStart={releaseRailLanding}
      onPointerDown={releaseRailLanding}
      onKeyDown={releaseRailLanding}
    >
      {railState !== null ? (
        <ViewTransition key={railState.kind} default="none" enter="part-enter" exit="part-exit">
          <StateView
            className={styles.railState}
            title={railState.kind === 'error' ? `Couldn’t load ${historyLabel}.` : railState.message}
            {...(railState.kind === 'error' ? { body: railState.message } : {})}
            {...(railState.kind === 'error' && onRetry ? { action: { label: 'Retry', onClick: onRetry } } : {})}
          />
        </ViewTransition>
      ) : batches.length === 0 ? null : (
        <>
          <PrependPin batches={batches} height={virtualHeight} scroller={feedRef} scrollToEnd={feedVirtualizer.scrollToEnd} />
          <InfiniteStatus
            hasNextPage={hasNextPage}
            isFetchingNextPage={isFetchingNextPage}
            isFetchNextPageError={isFetchNextPageError}
            fetchNextPage={() => { onLoadMore?.(); }}
            scrollRoot={feedRef}
            itemCount={batches.length}
            endLabel={`Start, ${String(batches.length)} ${batches.length === 1 ? 'batch' : 'batches'}`}
            enabled={!historyReadOnly}
          />
          <div ref={virtualListRef} className={styles.virtualList} data-testid="sidebar-virtual-list" style={{ height: `${virtualHeight}px` }}>
            {/* Inline top instead of transform: Firefox places anchored popovers
                without ancestor transforms (docs/native-anchors.md). */}
            {renderRows.map((virtualRow) => {
              const batch = batches[virtualRow.index];
              if (!batch) return null;
              return (
                <div
                  key={virtualRow.key}
                  className={styles.virtualRow}
                  data-index={virtualRow.index}
                  ref={feedVirtualizer.measureElement}
                  style={{ top: `${virtualRow.start - (virtualRows.length > 0 ? scrollMargin : 0)}px` }}
                >
                  <SidebarFeedRow
                    batch={batch}
                    isActive={batch.id === activeBatchId}
                    showThumbnail={showThumbnail}
                    seen={seenBatchIds.has(batch.id)}
                    readOnly={historyReadOnly}
                    onSelect={onSelect}
                    onTogglePin={onTogglePin}
                  />
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
});

function Sidebar({
  id,
  dataOpen = false,
  inertClosed = false,
  collapsed = false,
  onCollapse,
  history,
  models,
  activeBatchId,
  historyQ,
  archivedCount,
  promptsEnabled = false,
  textModelsEnabled = false,
  theme = 'light',
  error = null,
  historyReadOnly = false,
  isFetchingNextPage = false,
  isFetchNextPageError = false,
  hasNextPage = false,
  onSelect,
  onSelectView,
  onClear,
  onToggleTheme,
  onRetry,
  onLoadMore,
  ref,
}: SidebarProps) {
  // Live rows (the Canvas renders a deferred snapshot): the rail marks what it
  // renders in its own seen view (lib/seenBatches 'rail'), so a batch it
  // commits one urgent pass early never counts as seen for the Canvas.
  const batches = history.items;
  const backends = useMemo(() => new Set(models.map((model) => model.backend)).size, [models]);
  const nextTheme: Theme = theme === 'dark' ? 'light' : 'dark';
  const themeTip = `Switch to ${nextTheme} theme`;
  const isPhone = useIsPhone();
  // Mirror the desktop sidebar's presence and collapse state onto :root so
  // global.css derives --content-inset-left via an O(1) attribute selector
  // instead of a root-wide :has(#atelier-sidebar) check on every DOM mutation.
  useLayoutEffect(() => {
    document.documentElement.dataset.sidebarInset = collapsed ? 'collapsed' : 'open';
    return () => { delete document.documentElement.dataset.sidebarInset; };
  }, [collapsed]);
  const q = useAtelierStore((state) => state.q);
  const setQ = useAtelierStore((state) => state.setQ);
  const view = useAtelierStore((state) => state.view);
  const setSidebarOpen = useAtelierStore((state) => state.setSidebarOpen);
  const addToast = useAtelierStore((state) => state.addToast);
  const collectionsQuery = useCollections();
  const createCollection = useCreateCollection();
  const renameCollection = useRenameCollection();
  const deleteCollection = useDeleteCollection();
  const togglePin = useTogglePin({ activeView: view, q: historyQ });
  // Stable callbacks so the memoized SidebarFeedRow's shallow compare holds.
  // mutate is referentially stable in TanStack v5; onSelect is a stable prop.
  const togglePinMutate = togglePin.mutate;
  const handleTogglePin = useCallback(
    (batchId: string, pinned: boolean) => { togglePinMutate({ batchId, pinned }); },
    [togglePinMutate],
  );
  const handleSelectBatch = useCallback((batchId: string) => { onSelect(batchId); }, [onSelect]);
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
  // The rail's empty and error states render from one deferred snapshot, so
  // switching between them (or to the list) commits in a Transition and the
  // state's part boundary fades it in and out.
  const emptyMessage = batches.length === 0 ? emptyCopy(view, collections, q, summary.totalCount) : null;
  const liveRailState = useMemo(() => (
    error && batches.length === 0 ? { kind: 'error' as const, message: error }
      : emptyMessage !== null ? { kind: 'empty' as const, message: emptyMessage }
        : null
  ), [error, batches.length, emptyMessage]);
  const railState = useDeferredValue(liveRailState);
  const isArchive = view.kind === 'archive';
  // The recent-generations feed is a Canvas concept. Full-screen management
  // views (Archive, Prompt Library, Text models) suppress it but keep the Library rail
  // byte-identical to the normal view — only the contextually-irrelevant
  // feed list is dropped.
  const hideFeed = isArchive || view.kind === 'prompts' || view.kind === 'text-models';
  const railScope = railScopeKey(view, historyQ);
  const [inlineState, setInlineState] = useState<InlineState>(IDLE);
  const [inlineContext, setInlineContext] = useState<InlineContext | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Collection | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const reorderCollections = useReorderCollections({
    onAnnounce: setLiveAnnouncement,
    onErrorToast: (message) => { addToast(message, 'error'); },
  });
  const inputRef = useRef<HTMLInputElement | null>(null);
  const searchToggleRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchPressOpenRef = useRef<boolean | null>(null);
  const restoreFocusIndex = useRef(0);
  const lastCountMap = useRef<Map<string, number>>(new Map());
  const suppressBlurCommit = useRef(false);
  const collectionLiRefs = useRef<Map<string, HTMLLIElement | null>>(new Map());
  const inlineEdit = useInlineEdit<InlineKind>({
    commitOnBlur: true,
    onCommit: (kind, draft) => {
      const name = draft.trim();
      const context = inlineContext;
      setInlineContext(null);
      if (!name || context?.kind !== kind) {
        focusRow(restoreFocusIndex.current);
        return;
      }
      if (kind === 'creating') {
        createCollection.mutateAsync({ name })
          .then(() => {
            addToast('Collection created');
            focusRow(restoreFocusIndex.current);
          })
          .catch((mutationError: unknown) => {
            addToast(describeError(mutationError, "Couldn't save the collection."), 'error');
          });
        return;
      }
      if (context.kind === 'renaming') {
        if (name === context.name) {
          focusRow(restoreFocusIndex.current);
          return;
        }
        renameCollection.mutateAsync({ id: context.id, name })
          .then(() => {
            addToast('Collection renamed');
            focusRow(restoreFocusIndex.current);
          })
          .catch((mutationError: unknown) => {
            addToast(describeError(mutationError, "Couldn't save the collection."), 'error');
          });
      }
    },
    onCancel: () => {
      setInlineContext(null);
      focusRow(restoreFocusIndex.current);
    },
  });

  const rows = useMemo<readonly LibraryRow[]>(
    () => buildLibraryRows(collections, summary, isArchive),
    [collections, summary, isArchive],
  );

  const activeLibraryIndex = Math.max(0, rows.findIndex((row) => row.kind !== 'new' && appViewEquals(row.view, view)));
  const { rowRefs, onKeyDown: onLibraryKeyDown } = useRovingTabIndex<HTMLButtonElement>(rows.length, activeLibraryIndex);
  // A feed transition can suspend React's delegated events while the rail
  // is still live. Keep Home and End on the rail itself, and reveal the
  // focused row after WebKit has released the old scroll position.
  const bindLibraryEdges = (library: HTMLElement | null) => {
    if (!library) return;
    const onEdge = (event: KeyboardEvent) => {
      if (event.key !== 'Home' && event.key !== 'End') return;
      onLibraryKeyDown(event);
      if (!event.defaultPrevented) return;
      const target = library.querySelector<HTMLElement>('button[tabindex="0"]');
      requestAnimationFrame(() => {
        if (target && document.activeElement === target) target.scrollIntoView({ block: 'nearest' });
      });
    };
    library.addEventListener('keydown', onEdge);
    return () => { library.removeEventListener('keydown', onEdge); };
  };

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

  function focusRow(index: number) {
    const target = rowRefs.current[index] ?? null;
    runWhenReachable(() => { target?.focus(); }, target);
  }

  const cancelSearch = () => {
    setInlineState(IDLE);
    if (isPhone && inlineState.kind === 'searching') {
      setQ('');
      setSearchOpen(false);
    }
  };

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
    disabled: isArchive || inlineState.kind !== 'idle' || inlineEdit.isActive,
    onAnnounce: setLiveAnnouncement,
  });

  const dropIndicatorTop = collectionReorder.dropIndicatorTop;

  const renderNameInput = (labelId: string) => (
    <div className={styles.libInputWrap}>
      <label className="srOnly" htmlFor={labelId}>Collection name</label>
      <input
        ref={inputRef}
        id={labelId}
        className={styles.libNameInput}
        value={inlineEdit.inputProps.value}
        onChange={inlineEdit.inputProps.onChange}
        onFocus={(event) => { event.target.select(); }}
        onBlur={(event) => {
          if (suppressBlurCommit.current || isInlineCancelTarget(event.relatedTarget)) {
            suppressBlurCommit.current = false;
            inlineEdit.cancel();
            return;
          }
          inlineEdit.inputProps.onBlur(event);
        }}
        onKeyDown={inlineEdit.inputProps.onKeyDown}
      />
    </div>
  );

  const renderLibraryRow = (row: LibraryRow, index: number) => {
    const isActive = row.kind !== 'new' && appViewEquals(row.view, view);
    const rowClass = `${styles.libRow} ${isActive ? 'railActiveBar' : ''}`;
    const refForRow = (node: HTMLButtonElement | null) => {
      rowRefs.current[index] = node;
    };
    if (row.kind === 'new') {
      return (
        <li key="new" className={styles.libNewRow}>
          {inlineContext?.kind === 'creating'
            ? renderNameInput('collection-create-name')
            : (
              <button
                ref={refForRow}
                className={`${styles.libRow} ${styles.libNewButton}`}
                type="button"
                onClick={() => { beginCreate(index); }}
              >
                <I.plus aria-hidden="true" /><span>{row.label}</span>
              </button>
              )}
        </li>
      );
    }
    if (row.kind === 'collection' && inlineContext?.kind === 'renaming' && inlineContext.id === row.collection.id) {
      return (
        <li key={row.collection.id} className={styles.libCollectionRow}>
          {renderNameInput(`collection-rename-${row.collection.id}`)}
        </li>
      );
    }
    const label = row.kind === 'collection' ? row.collection.name : row.label;
    const count = row.count;
    const isCollection = row.kind === 'collection';
    const isDraggingThis = isCollection && collectionReorder.isDragging && collectionReorder.suppressClick(row.collection.id);
    const button = (
      <button
        ref={refForRow}
        className={rowClass}
        type="button"
        data-active={isActive ? 'true' : 'false'}
        aria-current={isActive ? 'page' : undefined}
        aria-pressed={isActive}
        onClick={() => {
          if (isCollection && collectionReorder.suppressClick(row.collection.id)) return;
          onSelectView(row.view);
          if (isPhone) setInlineState(IDLE);
        }}
        onDoubleClick={() => {
          if (row.kind === 'collection') beginRename(row.collection, index);
        }}
        {...(isCollection ? {
          ...collectionReorder.pointerHandlers(row.collection.id),
          ...(collectionReorder.keyboardHandlers(row.collection.id) ?? {}),
        } : {})}
      >
        <span className={styles.libIcon} aria-hidden="true">
          {isCollection ? (
            <>
              <span className={styles.libGrip} aria-hidden="true"><I.grip /></span>
              <span className={styles.libFolder} aria-hidden="true"><I.folder /></span>
            </>
          ) : row.kind === 'pinned' ? <I.star /> : <I.inbox />}
        </span>
        <span className={styles.libLabel}>{label}</span>
        <span className={styles.libCount}>{count}</span>
      </button>
    );
    if (!isCollection) return <li key={row.kind}>{button}</li>;
    return (
      <li
        key={row.collection.id}
        className={styles.libCollectionRow}
        data-dragging={isDraggingThis ? 'true' : 'false'}
        ref={(node) => {
          if (node) collectionLiRefs.current.set(row.collection.id, node);
          else collectionLiRefs.current.delete(row.collection.id);
        }}
      >
        {button}
        <button
          className={styles.libDelete}
          type="button"
          aria-label={`Delete collection ${row.collection.name}`}
          data-tip="Delete collection"
          data-tip-place="above-end"
          onPointerDown={(event) => { event.stopPropagation(); }}
          onClick={() => { setDeleteTarget(row.collection); }}
        >
          <I.close />
        </button>
      </li>
    );
  };

  const searchVisible = view.kind !== 'archive' && (isPhone || searchOpen || q.trim() !== '');
  const historyLabel = scopeTitle(view, collections);

  return (
    <aside
      ref={ref}
      id={id}
      className={styles.sidebar}
      data-open={dataOpen ? 'true' : 'false'}
      data-collapsed={collapsed ? 'true' : undefined}
      aria-label="Sidebar"
      aria-hidden={inertClosed ? true : undefined}
      inert={inertClosed || undefined}
    >
      <header className={styles.header}>
        <Mark />
        <div className={styles.title}>Atelier</div>
        {onCollapse && !isPhone && (
          <button
            className={styles.collapseBtn}
            type="button"
            aria-label="Collapse sidebar"
            data-sidebar-collapse=""
            onClick={event => {
              if (event.detail > 0) requestComposerYield(event.nativeEvent);
              onCollapse();
            }}
          >
            <I.chevronLeft />
          </button>
        )}
        {isPhone && (
          <button className={styles.closeBtn} type="button" aria-label="Close menu" onClick={() => { setSidebarOpen(false); }}>
            <I.close />
          </button>
        )}
      </header>

      <div className={styles.railBody} data-testid="sidebar-rail-body">
      <nav
        ref={bindLibraryEdges}
        className={styles.library}
        aria-label="Library"
        onKeyDown={event => { if (!event.defaultPrevented) onLibraryKeyDown(event); }}
      >
          <div className={styles.section} data-zone="head">
            <span role="heading" aria-level={2}>Library</span>
            {isPhone && (inlineState.kind !== 'idle' || inlineEdit.isActive) ? (
              <button
                className={styles.cancelText}
                type="button"
                aria-label="Cancel"
                data-cancel-inline="true"
                onPointerDown={() => { suppressBlurCommit.current = true; }}
                onMouseDown={() => { suppressBlurCommit.current = true; }}
                onClick={() => {
                  suppressBlurCommit.current = true;
                  if (inlineEdit.isActive) inlineEdit.cancel();
                  else cancelSearch();
                }}
              >
                Cancel
              </button>
            ) : (
              !isPhone && (
                <button
                  ref={searchToggleRef}
                  className={buttons.iconAction}
                  type="button"
                  aria-label="Search prompts"
                  aria-pressed={searchOpen}
                  data-size="26"
                  data-tip="Search prompts"
                  data-tip-place="below"
                  // A press on the toggle blurs an empty field first, which
                  // closes search: read the state the press started from, so
                  // the click closes it instead of opening it again.
                  // Primary presses only, and only until the press ends: one
                  // that never becomes a click (dragged off, cancelled) must
                  // not answer a later keyboard activation. The click, when
                  // there is one, is dispatched before the timer runs.
                  onPointerDown={(event) => {
                    if (event.button !== 0) return;
                    searchPressOpenRef.current = searchOpen;
                    const end = () => {
                      window.removeEventListener('pointerup', end, true);
                      window.removeEventListener('pointercancel', end, true);
                      window.setTimeout(() => { searchPressOpenRef.current = null; }, 0);
                    };
                    window.addEventListener('pointerup', end, true);
                    window.addEventListener('pointercancel', end, true);
                  }}
                  onClick={() => {
                    const opening = !(searchPressOpenRef.current ?? searchOpen);
                    searchPressOpenRef.current = null;
                    setSearchOpen(opening);
                    if (opening) {
                      setInlineState({ kind: 'searching' });
                      // The field mounts with this flush: type straight away.
                      runWhenReachable(() => { searchInputRef.current?.focus(); });
                    } else if (q.trim() === '') {
                      setInlineState(IDLE);
                    }
                  }}
                >
                  <I.search />
                </button>
              )
            )}
          </div>
          {searchVisible && (
            <div className={styles.searchRow} data-zone="entry">
              <input
                ref={searchInputRef}
                type="search"
                autoComplete="off"
                enterKeyHint="search"
                spellCheck={false}
                className={styles.searchInput}
                aria-label="Search prompts"
                data-mobile={isPhone ? 'true' : 'false'}
                placeholder="Search prompts…"
                value={q}
                onFocus={() => { setInlineState({ kind: 'searching' }); }}
                onChange={(event) => { setQ(event.target.value); }}
                onBlur={() => {
                  if (!isPhone && q.trim() === '') {
                    setSearchOpen(false);
                    setInlineState(IDLE);
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    setQ('');
                    setSearchOpen(false);
                    setInlineState(IDLE);
                    // Restore focus to the toggle that opened search so the
                    // rail keyboard loop isn't dropped to <body>. Deferred so
                    // the toggle (re)mounts after this state flush first.
                    runWhenReachable(() => { searchToggleRef.current?.focus(); });
                  }
                }}
              />
            </div>
          )}
          <ul
            className={styles.libList}
            role="list"
            data-zone="body"
            data-drag-active={collectionReorder.isDragging ? 'true' : 'false'}
            data-reorderable={isArchive ? 'false' : 'true'}
          >
            {rows.map(renderLibraryRow)}
            {dropIndicatorTop !== null && (
              <li
                aria-hidden="true"
                className={styles.libDropIndicator}
                style={{ transform: `translateY(${dropIndicatorTop}px)` }}
              />
            )}
          </ul>
          {collections.length === 0 && (
            <div className={styles.libMicrocopy}>Group related batches into collections.</div>
          )}
          <div className="srOnly" aria-live="polite" aria-atomic="true">{liveAnnouncement}</div>
      </nav>

      {!hideFeed && (
        <div className={styles.section} data-zone="head">
          <span role="heading" aria-level={2}>{historyLabel}</span>
          {(view.kind === 'unsorted' || view.kind === 'collection') && batches.length > 0 && q.trim() === '' && (
            <button className={buttons.iconAction} data-size="26" type="button" aria-label="Archive all" data-tip="Archive all" data-tip-place="below" disabled={historyReadOnly} onClick={onClear}>
              <I.archive />
            </button>
          )}
        </div>
      )}

      {!hideFeed && (
        <SidebarFeedList
          batches={batches}
          activeBatchId={activeBatchId}
          historyReadOnly={historyReadOnly}
          hasNextPage={hasNextPage}
          isFetchingNextPage={isFetchingNextPage}
          isFetchNextPageError={isFetchNextPageError}
          error={error}
          historyLabel={historyLabel}
          railState={railState}
          railScope={railScope}
          showThumbnail={!isPhone || dataOpen}
          onSelect={handleSelectBatch}
          onTogglePin={handleTogglePin}
          onRetry={onRetry}
          onLoadMore={onLoadMore}
        />
      )}

      {hideFeed && <div className={styles.spacer} data-testid="sidebar-spacer" aria-hidden="true" />}

      {promptsEnabled && (
        <button
          className={`${styles.archiveBtn} ${view.kind === 'prompts' ? styles.archiveActive : ''}`}
          type="button"
          aria-label="Prompt Library"
          aria-pressed={view.kind === 'prompts'}
          aria-current={view.kind === 'prompts' ? 'page' : undefined}
          onClick={() => { onSelectView(APP_VIEW_PROMPTS); }}
        >
          <span className={styles.archiveChip} aria-hidden="true"><I.library /></span>
          <span className={styles.archiveLabel}>Prompt Library</span>
        </button>
      )}

      {textModelsEnabled && (
        <button
          className={`${styles.archiveBtn} ${view.kind === 'text-models' ? styles.archiveActive : ''}`}
          type="button"
          aria-label="Text models"
          aria-pressed={view.kind === 'text-models'}
          aria-current={view.kind === 'text-models' ? 'page' : undefined}
          onClick={() => { onSelectView(APP_VIEW_TEXT_MODELS); }}
        >
          <span className={styles.archiveChip} aria-hidden="true"><I.chip /></span>
          <span className={styles.archiveLabel}>Text models</span>
        </button>
      )}

      <button
        className={`${styles.archiveBtn} ${view.kind === 'archive' ? styles.archiveActive : ''}`}
        type="button"
        aria-label="Archive"
        aria-pressed={view.kind === 'archive'}
        aria-current={view.kind === 'archive' ? 'page' : undefined}
        onClick={() => { onSelectView(APP_VIEW_ARCHIVE); }}
      >
        <span className={styles.archiveChip} aria-hidden="true"><I.archive /></span>
        <span className={styles.archiveLabel}>Archive</span>
        {archivedCount > 0 && <span className={styles.archiveCount}>{archivedCount}</span>}
      </button>

      <footer className={styles.footer} data-zone="foot">
        <span className={styles.dot} />
        <Meta className={styles.footerLabel} items={[`${String(models.length)} models`, `${String(backends)} backends`]} />
        <button
          className={`${buttons.iconAction} ${styles.footerBtn}`}
          data-size="26"
          type="button"
          aria-label="API keys"
          data-tip="API keys"
          data-tip-place="above-end"
          onClick={() => { useAtelierStore.getState().openByok(); }}
        >
          <I.settings />
        </button>
        {onToggleTheme && (
          <button
            className={`${buttons.iconAction} ${styles.footerBtn}`}
            data-size="26"
            type="button"
            aria-label={themeTip}
            aria-pressed={theme === 'dark'}
            data-tip={`${nextTheme === 'light' ? 'Light' : 'Dark'} theme`}
            data-tip-place="above-end"
            onClick={onToggleTheme}
          >
            {theme === 'dark' ? <I.sun /> : <I.moon />}
          </button>
        )}
      </footer>
      </div>

      {deleteTarget && (
        <ConfirmDialog
          open
          title={deleteTarget.name ? `Delete “${deleteTarget.name}”?` : 'Delete collection?'}
          body="Batches will return to Unsorted."
          confirmLabel="Delete collection"
          cancelLabel="Cancel"
          danger
          closeOnBackdrop={false}
          onConfirm={() => {
            const target = deleteTarget;
            setDeleteTarget(null);
            deleteCollection.mutate({ id: target.id });
          }}
          onCancel={() => { setDeleteTarget(null); }}
        />
      )}
    </aside>
  );
}

// memo: App re-renders on every SSE partial/terminal frame (history cache
// writes). App-passed props are referentially stable
// (history/models useMemo'd, handlers useCallback'd) so memo prevents the
// full history rail from reconciling on each streaming preview frame.
export default memo(Sidebar);
