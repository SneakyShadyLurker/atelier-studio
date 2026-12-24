/*
 * Overlay harness for the real-browser lane (web/e2e/*.spec.ts).
 *
 * Mounts ONLY the shared overlay scaffolds, with stub data, so the browser
 * specs can assert focus containment, Escape, light dismiss and background
 * inerting without booting the API. Dev-server only — Vite builds `index.html`
 * alone (see build.rollupOptions.input), so nothing here reaches dist.
 */
import type { Batch, DraftTemplateRequest, DraftTemplateResponse, DraftVariableListRequest, DraftVariableListResponse, GptModerationNotice, LibraryCoverageResponse, LibraryDiagnosisResponse, Model, TemplateChange, TextModelsResponse } from '@atelier/shared';
import { RATIO_VALUES, TEXT_USER_TASKS } from '@atelier/shared';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import BatchOverflowMenu from '../../src/components/BatchOverflowMenu';
import CharacterCardDialog from '../../src/components/CharacterCardDialog';
import Canvas from '../../src/components/Canvas';
import { DialogShell } from '../../src/components/DialogShell';
import dialogStyles from '../../src/styles/dialog.module.css';
import Lightbox from '../../src/components/Lightbox';
import ImageTile from '../../src/components/tile/ImageTile';
import PromptPicker from '../../src/components/PromptPicker';
import PromptManager from '../../src/components/PromptManager';
import Composer from '../../src/components/Composer';
import SaveTemplateDialog from '../../src/components/SaveTemplateDialog';
import { promptKeys } from '../../src/api/prompts';
import { historyKeys, type HistoryData } from '../../src/api/history';
import { estimateBatchHeight, feedGeometry, readFeedChrome, readFeedContainerWidth } from '../../src/lib/feedEstimate';
import { getRatioDefinition } from '../../src/lib/ratios';
import { useHistory } from '../../src/hooks/useHistory';
import { APP_VIEW_UNSORTED, initialAtelierState, useAtelierStore, type AppView } from '../../src/store/atelier';
import ModerationNotice from '../../src/components/ModerationNotice';
import FailedTile from '../../src/components/tile/FailedTile';
import { InfiniteStatus } from '../../src/components/InfiniteStatus';
import Toast from '../../src/components/Toast';
import { useTooltipDismiss } from '../../src/hooks/useTooltipDismiss';
import { useKeyboard } from '../../src/hooks/useKeyboard';
import { useExitTransition } from '../../src/hooks/useExitTransition';
import { readSseFrames } from '../../src/api/sse';
// Production's global stylesheet (it imports tokens.css itself): reset,
// box-sizing, typography, .srOnly and the data-tip primitive. Importing only
// the tokens left every overlay's geometry and pixels unlike production.
import '../../src/styles/global.css';

const BATCH: Batch = {
  id: 'batch-1',
  prompt: 'harness batch',
  ratio: '1:1',
  modelId: 'gpt-image-2.6-sunburst',
  modelLabel: 'GPT Image',
  createdAt: 1,
  collectionId: null,
  pinned: false,
  status: 'done',
  tiles: [],
};

function ModerationCase() {
  const [input, setInput] = useState('My original creative brief');
  const announce = async (moderation: GptModerationNotice) => {
    const frame = `event: error\ndata: ${JSON.stringify({ message: 'Content check', moderation })}\n\n`;
    const body = new Response(frame).body;
    if (body) for await (const _frame of readSseFrames(body)) { /* Exercise the real event-to-notice path. */ }
  };
  return (
    <main style={{ maxWidth: 720, margin: '32px auto', padding: 20, fontFamily: 'var(--sans)', color: 'var(--ink)' }}>
      <h1>Atelier</h1>
      <label htmlFor="moderation-input">Your brief</label>
      <textarea id="moderation-input" value={input} onChange={(event) => { setInput(event.target.value); }} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginBlock: 16 }} />
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 24 }}>
        <button type="button" onClick={() => { void announce({ reason: 'sexual-age', categories: ['nudity'], target: 'text', modelLabel: 'GPT-6.2 Sol' }); }}>Preview nudity block</button>
        <button type="button" onClick={() => { void announce({ reason: 'sexual-age', categories: ['sexual-age'], target: 'text' }); }}>Preview age block</button>
        <button type="button" onClick={() => { void announce({ reason: 'graphic-violence', target: 'image' }); }}>Preview violence block</button>
        <button type="button" onClick={() => { void announce({ reason: 'sexual-age-and-violence', categories: ['nudity', 'sexual-age', 'graphic-violence'], target: 'text' }); }}>Preview all reasons</button>
        <button type="button" onClick={() => { void announce({ reason: 'unavailable', target: 'image' }); }}>Preview unavailable check</button>
      </div>
      <div style={{ maxWidth: 360 }}>
        <FailedTile tile={{ id: 'blocked', seed: 1, status: 'failed', completedAt: 1, error: 'content-policy violation', moderation: { reason: 'graphic-violence', target: 'image' } }} aspectRatio="16 / 9" onDismiss={() => undefined} onRetry={() => undefined} />
      </div>
      <ModerationNotice />
    </main>
  );
}

function DialogCase() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" id="background" onClick={() => { setOpen(true); }}>background + open</button>
      <button type="button" id="background-2">background 2</button>
      <DialogShell open={open} onCancel={() => { setOpen(false); }} label="Harness dialog">
        <div>
          <button type="button" id="first">first</button>
          <input id="middle" aria-label="middle" />
          <button type="button" id="last">last</button>
        </div>
      </DialogShell>
    </>
  );
}

// Controlled interruptions exercise the production lifetime hook and shell.
function MotionDialogCase() {
  const [open, setOpen] = useState(false);
  const { closing, requestClose, cancelClose } = useExitTransition(() => { setOpen(false); }, open);
  return <>
    <button id="motion-open" type="button" onClick={() => { setOpen(true); }}>Open motion dialog</button>
    <DialogShell open={open} closing={closing} onCancel={requestClose} label="Motion dialog">
      <div data-testid="motion-card" data-closing={closing ? 'true' : undefined} className={dialogStyles.dialog}>
        <button id="motion-close" type="button" onClick={requestClose}>Close motion dialog</button>
        <button id="motion-reopen" type="button" onClick={cancelClose}>Keep motion dialog</button>
      </div>
    </DialogShell>
  </>;
}

function TallDialogCase() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => { setOpen(true); }}>Open tall dialog</button>
      <DialogShell open={open} onCancel={() => { setOpen(false); }} label="Tall dialog">
        <div className={dialogStyles.dialog}>
          <div className={dialogStyles.handle} aria-hidden="true" />
          <h2 className={dialogStyles.title}>A longer form</h2>
          <p className={dialogStyles.body}>Every field and the final action remain reachable in a short viewport.</p>
          {Array.from({ length: 8 }, (_, index) => (
            <label key={index} className={dialogStyles.inputRow}>
              <input className={dialogStyles.input} aria-label={`Field ${index + 1}`} placeholder={`Field ${index + 1}`} />
            </label>
          ))}
          <div className={dialogStyles.actions}>
            <button type="button" onClick={() => { setOpen(false); }}>Cancel</button>
            <div className={dialogStyles.actionsRight}>
              <button type="button" onClick={() => { setOpen(false); }}>Finish</button>
            </div>
          </div>
        </div>
      </DialogShell>
    </>
  );
}

/* Every optional image action on. `?width=` sets the tile column (default
   220px, the grid's narrowest `--tile-min`): `phone` fills a phone column, a
   number is a column width in px. `?aspect=16:9` (or any `w:h`) sets the
   tile ratio; default 1:1. */
function TileActionsCase() {
  const tile = EDIT_BATCH.tiles[0];
  if (tile?.status !== 'done') return <></>;
  const params = new URLSearchParams(window.location.search);
  const widthParam = params.get('width');
  const width = widthParam === 'phone'
    ? 'calc(100vw - 32px)'
    : widthParam && Number.isFinite(Number(widthParam)) ? Number(widthParam) : 220;
  const [ratioW = '1', ratioH = '1'] = (params.get('aspect') ?? '1:1').split(':');
  return (
    <main style={{ width, margin: '24px auto' }}>
      <ImageTile
        tile={tile}
        index={0}
        ratio={`${ratioW}:${ratioH}`}
        aspectRatio={`${ratioW} / ${ratioH}`}
        canEdit
        canAnimate
        canTellStory
        canCreateCard
        onOpen={() => undefined}
        onDownload={() => undefined}
        onDelete={() => undefined}
        onEdit={() => Promise.resolve(true)}
        onAnimate={() => Promise.resolve(true)}
        onTellStory={() => Promise.resolve(true)}
        onCreateCard={() => Promise.resolve(true)}
      />
    </main>
  );
}

function MenuCase() {
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState('none');
  return (
    <>
      <button type="button" id="outside">outside</button>
      <button type="button" id="trigger" ref={anchorRef} onClick={() => { setOpen((v) => !v); }}>more</button>
      <output id="picked">{picked}</output>
      <BatchOverflowMenu
        batch={BATCH}
        anchorRef={anchorRef}
        open={open}
        promptsEnabled
        readOnlyActions={false}
        onSelect={(action) => { setPicked(action); setOpen(false); }}
        onClose={() => { setOpen(false); }}
      />
    </>
  );
}

const MODEL: Model = {
  id: 'gpt-image-2.6-sunburst',
  name: 'GPT Image',
  backend: 'cloud',
  tag: 'cloud',
  latency: 'slow',
  supportedRatios: ['1:1'],
  concurrencyCapPerUser: 4,
  maxCountPerBatch: 4,
  pool: 'shared',
  supportsReferenceImages: true,
};

const EDIT_BATCH: Batch = {
  ...BATCH,
  tiles: [{
    id: 'edit-tile',
    status: 'done',
    url: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800"%3E%3Crect width="800" height="800" fill="%236e8b74"/%3E%3Ccircle cx="400" cy="350" r="190" fill="%23d7c9a6"/%3E%3C/svg%3E',
    ext: 'png',
    mime: 'image/png',
    seed: 1,
    completedAt: 1,
  }],
};

function EditActionsCase() {
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const tile = EDIT_BATCH.tiles[0];
  if (tile?.status !== 'done') return <></>;

  return (
    <>
      <main style={{ width: 'min(420px, calc(100vw - 32px))', margin: '32px auto' }}>
        <ImageTile
          tile={tile}
          index={0}
          ratio="1:1"
          aspectRatio="1 / 1"
          canEdit
          onOpen={() => { setLightboxOpen(true); }}
          onDownload={() => undefined}
          onDelete={() => undefined}
          onEdit={() => Promise.resolve(true)}
        />
      </main>
      {lightboxOpen && (
        <Lightbox
          batch={EDIT_BATCH}
          modelById={new Map([[MODEL.id, MODEL]])}
          triggerKey={tile.id}
          deleteVariant="archive"
          onClose={() => { setLightboxOpen(false); }}
          onDownload={() => undefined}
          onDelete={() => undefined}
        />
      )}
    </>
  );
}

// `n` batches in FEED order (what Canvas receives): oldest first, newest last.
function feedBatches(count: number, startAt = 0): Batch[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `batch-${startAt + i}`,
    prompt: `Prompt ${startAt + i}`,
    ratio: '1:1' as const,
    modelId: MODEL.id,
    modelLabel: MODEL.name,
    createdAt: startAt + i + 1,
    collectionId: null,
    pinned: false,
    status: 'done' as const,
    tiles: [{
      id: `tile-${startAt + i}`,
      status: 'done' as const,
      url: '/e2e/harness/index.html',
      ext: 'png' as const,
      mime: 'image/png' as const,
      seed: i,
      completedAt: startAt + i + 1,
    }],
  }));
}

/* `?mix=1`: tile counts 1-4 and three ratios in rotation, so the estimate
   geometry check (feed.spec) sees every grid shape the feed lays out. */
const MIX_RATIOS = ['1:1', '9:16', '16:9'] as const;
function copyTiles(batch: Batch, ids: readonly string[]): Batch['tiles'] {
  const [first] = batch.tiles;
  return first ? ids.map((id) => ({ ...first, id })) : [];
}

function mixFeed(batches: Batch[]): Batch[] {
  return batches.map((batch, index) => ({
    ...batch,
    ratio: MIX_RATIOS[index % MIX_RATIOS.length] ?? '1:1',
    tiles: copyTiles(batch, Array.from({ length: (index % 4) + 1 }, (_, tile) => `${batch.id}-tile-${String(tile)}`)),
  }));
}

/* The estimate the Canvas lays an unmeasured row out at, from the same
   geometry it reads (lib/feedEstimate), for the rendered-vs-estimated check. */
function exposeFeedEstimate(batches: readonly Batch[]): void {
  (window as unknown as { __feedEstimate?: (id: string) => number | null }).__feedEstimate = (id) => {
    const scroller = document.querySelector<HTMLElement>('[data-testid="canvas-scroller"]');
    const batch = batches.find((candidate) => candidate.id === id);
    if (!scroller || !batch) return null;
    const phone = window.matchMedia('(width < 768px)').matches;
    return estimateBatchHeight(batch, feedGeometry(readFeedContainerWidth(scroller), phone, readFeedChrome()), batches[0]?.id === id);
  };
}

/* Canvas alone, with the composer's height reserved below it, so the feed specs
   can assert landing position, append direction and reader stability. `seed`
   sets how many batches exist; "queue" appends one, standing in for an SSE
   batch event. */
function FeedCase() {
  const params = new URLSearchParams(window.location.search);
  const seed = Number(params.get('seed') ?? '30');
  const mix = params.get('mix') === '1';
  const [batches, setBatches] = useState(() => (mix ? mixFeed(feedBatches(seed, 100)) : feedBatches(seed, 100)));
  const [olderLoaded, setOlderLoaded] = useState(0);
  const modelById = new Map([[MODEL.id, MODEL]]);
  exposeFeedEstimate(batches);
  return (
    // The left inset stands in for the sidebar rail. Tile height follows column
    // width, so a full-viewport canvas renders taller rows than production and
    // would misrepresent how close estimateBatchHeight actually is.
    <div style={{ position: 'fixed', inset: 0, paddingLeft: 248, display: 'flex', flexDirection: 'column' }}>
      <div style={{ flex: 1, minHeight: 0 }}>
        <Canvas
          batches={batches}
          modelById={modelById}
          collections={[]}
          activeView={APP_VIEW_UNSORTED}
          hasNextPage={false}
          isFetchingNextPage={false}
          onLoadMore={() => undefined}
          onBatchAction={() => undefined}
          promptsEnabled={false}
          onTileAction={() => undefined}
          onOpenTile={() => undefined}
          q=""
        />
      </div>
      <div style={{ height: 120, borderTop: '1px solid #333', display: 'flex', alignItems: 'center', padding: '0 16px' }}>
        <button
          type="button"
          id="queue"
          onClick={() => { setBatches((current) => [...current, ...feedBatches(1, 100 + current.length)]); }}
        >
          queue one
        </button>
        <button
          type="button"
          id="load-older"
          onClick={() => {
            // Older history lands ABOVE the feed, the way an older page does.
            const next = olderLoaded + 1;
            setOlderLoaded(next);
            setBatches((current) => [...feedBatches(5, 100 - next * 5), ...current]);
          }}
        >
          load older
        </button>
      </div>
    </div>
  );
}

/* The feed with the Lightbox over it (overlays.spec.ts, focus restore),
   driven by the store's selection as in App. The page shell is inert while
   the viewer shows; the viewer unmounts when its batch leaves. Each batch
   holds two tiles. The spec removes tiles and batches from outside the inert
   page through `window.__harnessFeed`. */
declare global {
  interface Window {
    __harnessFeed?: { removeBatch: (batchId: string) => void; removeTile: (tileId: string) => void };
  }
}

const STILL = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#5b6470"/></svg>')}`;

/* `?ratio=9:16`: every batch takes that ratio and its tiles a render of the
   ratio's real pixel size, so the viewer lays out a full-size image the way
   it does in the app (the default still is 64px and never needs fitting).
   `?refs=2`: every tile carries that many reference images, so the viewer
   shows its reference strip (the spec serves `/api/uploads/harness-ref-*`). */
function renderStill(width: number, height: number): string {
  const w = String(width);
  const h = String(height);
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#5b6470"/><rect x="8" y="8" width="${String(width - 16)}" height="${String(height - 16)}" fill="none" stroke="#e8dcc0" stroke-width="16"/></svg>`)}`;
}

function FeedLightboxCase() {
  const [batches, setBatches] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const ratio = RATIO_VALUES.find((value) => value === params.get('ratio'));
    const size = ratio ? getRatioDefinition(ratio) : null;
    const url = size ? renderStill(size.w, size.h) : STILL;
    const refCount = Number(params.get('refs') ?? '0');
    const refs = refCount > 0 ? { refImageIds: Array.from({ length: refCount }, (_, ref) => `harness-ref-${String(ref + 1)}`) } : {};
    return feedBatches(6, 100).map((batch) => ({
      ...batch,
      ...(ratio ? { ratio } : {}),
      tiles: batch.tiles.flatMap((tile) => [{ ...tile, ...refs, url }, { ...tile, ...refs, id: `${tile.id}-b`, url, seed: tile.seed + 50 }]),
    }));
  });
  const open = useAtelierStore((state) => state.lightbox);
  useEffect(() => {
    window.__harnessFeed = {
      removeBatch: (batchId) => { setBatches((current) => current.filter((batch) => batch.id !== batchId)); },
      removeTile: (tileId) => {
        setBatches((current) => current.flatMap((batch) => {
          const tiles = batch.tiles.filter((tile) => tile.id !== tileId);
          return tiles.length > 0 ? [{ ...batch, tiles }] : [];
        }));
      },
    };
  }, []);
  const openBatch = open ? batches.find((batch) => batch.id === open.batchId) : undefined;
  // Inert only while the viewer shows. (App keys this on the selection alone,
  // so a batch removed underneath an open viewer leaves its shell inert.)
  const viewerShown = open !== null && openBatch !== undefined;
  const modelById = new Map([[MODEL.id, MODEL]]);
  return (
    <>
      <main inert={viewerShown || undefined} style={{ position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column' }}>
        <div style={{ flex: 1, minHeight: 0 }}>
          <Canvas
            batches={batches}
            modelById={modelById}
            collections={[]}
            activeView={APP_VIEW_UNSORTED}
            hasNextPage={false}
            isFetchingNextPage={false}
            onLoadMore={() => undefined}
            onBatchAction={() => undefined}
            promptsEnabled={false}
            onTileAction={() => undefined}
            onOpenTile={(batch, tile) => { useAtelierStore.getState().openLightbox(batch.id, tile.id); }}
            q=""
          />
        </div>
      </main>
      {open && openBatch && (
        <Lightbox
          batch={openBatch}
          modelById={modelById}
          triggerKey={open.tileId}
          deleteVariant="archive"
          onClose={() => { useAtelierStore.getState().closeLightbox(); }}
          onDownload={() => undefined}
          onDelete={() => undefined}
        />
      )}
    </>
  );
}

/* The plate (plate.spec.ts): the first-run canvas with no batches, or with
   `tiles=loading` one running batch holding a rendering tile beside a queued
   batch, so the plate wipe and the plate at rest can be read in a browser. */
const PLATE_NOW = Date.now();

function PlateCase() {
  const params = new URLSearchParams(window.location.search);
  const loading = params.get('tiles') === 'loading';
  // `?view=pinned|collection`: the scope-aware empty states.
  const scope = params.get('view');
  const view: AppView = scope === 'pinned' ? { kind: 'pinned' } : scope === 'collection' ? { kind: 'collection', id: 'harness-collection' } : APP_VIEW_UNSORTED;
  const collections = scope === 'collection' ? [{ id: 'harness-collection', name: 'Portraits', count: 0, archivedCount: 0, createdAt: 1 }] : [];
  const now = PLATE_NOW;
  const batches: Batch[] = loading
    ? [
        { ...BATCH, id: 'batch-plate-queued', prompt: 'Queued plate', modelId: MODEL.id, createdAt: now - 1, status: 'queued', queueLengthAhead: 1, tiles: [{ id: 'tile-plate-queued', seed: 1, status: 'loading' }] },
        { ...BATCH, id: 'batch-plate-running', prompt: 'Running plate', modelId: MODEL.id, createdAt: now, startedAt: now, status: 'running', tiles: [{ id: 'tile-plate-running', seed: 2, status: 'loading' }] },
      ]
    : [];
  return (
    <div style={{ position: 'fixed', inset: 0, paddingLeft: 248, display: 'flex', flexDirection: 'column' }}>
      <div style={{ flex: 1, minHeight: 0 }}>
        <Canvas
          batches={batches}
          modelById={new Map([[MODEL.id, MODEL]])}
          collections={collections}
          activeView={view}
          hasNextPage={false}
          isFetchingNextPage={false}
          onLoadMore={() => undefined}
          onBatchAction={() => undefined}
          promptsEnabled={false}
          onTileAction={() => undefined}
          onOpenTile={() => undefined}
          q=""
        />
      </div>
    </div>
  );
}

/* The phone shell the feed actually lives in: the composer FLOATS over the
   scroller (it does not take flow space), and publishes its distance from the
   viewport bottom as `--composer-top` — which is the only thing telling the
   canvas how much bottom room to reserve. FeedCase's in-flow footer cannot
   reproduce anything about content trapped behind the composer, so the phone
   specs need this shell. The newest batch is a 9:16 clip, the shape that
   pushes a tile's action row furthest down, unless `ratio=1:1` asks for a
   square one. */
function PhoneFeedCase() {
  const params = new URLSearchParams(window.location.search);
  const seed = Number(params.get('seed') ?? '4');
  const composerHeight = Number(params.get('composer') ?? '150');
  const newestRatio = params.get('ratio') === '1:1' ? '1:1' as const : '9:16' as const;
  const mix = params.get('mix') === '1';
  const [batches, setBatches] = useState(() => {
    const feed = mix ? mixFeed(feedBatches(seed, 100)) : feedBatches(seed, 100);
    const last = feed[feed.length - 1];
    if (last && !mix) feed[feed.length - 1] = { ...last, ratio: newestRatio };
    // `?pair=1`: the batch below the oldest holds two square tiles (the
    // intra-batch anchor spec fails one of them with #fail-tile-<n>).
    if (params.get('pair') === '1' && feed[1]) {
      const pair = feed[1];
      feed[1] = { ...pair, ratio: '1:1', tiles: copyTiles(pair, ['pair-tile-0', 'pair-tile-1']) };
    }
    // `?failed=N`: a failed batch of N tiles (default 1) just above the newest
    // one (failed-tile layout); `failedRatio=16:9` makes its tiles shallow.
    const failedCount = Number(params.get('failed') ?? 0);
    if (failedCount > 0) {
      const failedRatio = params.get('failedRatio') === '16:9' ? '16:9' as const : '1:1' as const;
      feed.splice(Math.max(0, feed.length - 1), 0, {
        ...BATCH,
        id: 'batch-failed',
        prompt: 'Failed prompt',
        ratio: failedRatio,
        modelId: MODEL.id,
        modelLabel: MODEL.name,
        createdAt: 99,
        tiles: Array.from({ length: failedCount }, (_, index) => ({
          id: index === 0 ? 'tile-failed' : `tile-failed-${String(index)}`, seed: 9 + index, status: 'failed' as const, error: 'connection lost' as const, completedAt: 99,
        })),
      });
    }
    return feed;
  });
  const modelById = new Map([[MODEL.id, MODEL]]);
  exposeFeedEstimate(batches);
  const failPairTile = (index: number) => {
    setBatches((current) => current.map((batch) => (batch.tiles.some((tile) => tile.id === `pair-tile-${String(index)}`)
      ? { ...batch, tiles: batch.tiles.map((tile) => (tile.id === `pair-tile-${String(index)}` ? { id: tile.id, seed: tile.seed, status: 'failed' as const, error: 'connection lost', completedAt: 99 } : tile)) }
      : batch)));
  };
  document.documentElement.style.setProperty('--composer-top', `${composerHeight}px`);
  return (
    <div style={{ position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={{ flex: 1, minHeight: 0 }}>
        <Canvas
          batches={batches}
          modelById={modelById}
          collections={[]}
          activeView={APP_VIEW_UNSORTED}
          hasNextPage={false}
          isFetchingNextPage={false}
          onLoadMore={() => undefined}
          onBatchAction={() => undefined}
          promptsEnabled={false}
          onTileAction={() => undefined}
          onOpenTile={() => undefined}
          q=""
        />
      </div>
      <div
        id="composer"
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: composerHeight,
          background: '#101010',
          borderTop: '1px solid #333',
        }}
      >
        <button
          type="button"
          id="queue"
          onClick={() => { setBatches((current) => [...current, ...feedBatches(1, 100 + current.length)]); }}
        >
          queue one
        </button>
        <button type="button" id="fail-tile-0" onClick={() => { failPairTile(0); }}>fail first</button>
        <button type="button" id="fail-tile-1" onClick={() => { failPairTile(1); }}>fail second</button>
      </div>
    </div>
  );
}

/* The feed on the real history query (useHistory), served by an in-page
   `/api/history` (installFeedHistoryServer) with `total` batches newest first,
   30 per page, and seeded with `pages` pages already read, so the specs can
   watch retention trim the cache, older pages load again, a refresh fail and
   recover, and new work arrive below a reader. The composer floats like
   PhoneFeedCase's, so `--composer-top` is published. */
const FEED_HISTORY_PAGE = 30;
interface FeedHistoryServer {
  total: number;
  /** Fail every history read with a 400 (non-retryable) while set. */
  fail: boolean;
  requests: string[];
}
const feedHistoryServer: FeedHistoryServer = { total: 200, fail: false, requests: [] };

function feedHistoryBatch(index: number): Batch {
  // index 0 is the newest; createdAt descends with it.
  const [batch] = feedBatches(1, 1000 - index);
  if (!batch) throw new Error('feedBatches(1) returned no batch');
  return batch;
}

function feedHistoryPage(cursor: string | null) {
  const start = cursor === null ? 0 : Number(cursor);
  const end = Math.min(feedHistoryServer.total, start + FEED_HISTORY_PAGE);
  return {
    items: Array.from({ length: end - start }, (_, offset) => feedHistoryBatch(start + offset)),
    nextCursor: end < feedHistoryServer.total ? String(end) : null,
  };
}

function installFeedHistoryServer(queryClient: QueryClient): void {
  const params = new URLSearchParams(window.location.search);
  feedHistoryServer.total = Number(params.get('total') ?? '200');
  const original = window.fetch.bind(window);
  const serve = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.href);
    if (url.pathname !== '/api/history') return original(input, init);
    feedHistoryServer.requests.push(url.search);
    if (feedHistoryServer.fail) {
      return Promise.resolve(new Response(JSON.stringify({ error: 'History unavailable' }), { status: 400, headers: { 'Content-Type': 'application/json' } }));
    }
    return Promise.resolve(new Response(JSON.stringify(feedHistoryPage(url.searchParams.get('cursor'))), { headers: { 'Content-Type': 'application/json' } }));
  };
  window.fetch = Object.assign(serve, { preconnect: original.preconnect });
  const seeded = Number(params.get('pages') ?? '5');
  const pages = [];
  const pageParams: (string | null)[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < seeded; page += 1) {
    pageParams.push(cursor);
    const read = feedHistoryPage(cursor);
    pages.push(read);
    cursor = read.nextCursor;
    if (cursor === null) break;
  }
  queryClient.setQueryData(historyKeys.list(), { pages, pageParams }, { updatedAt: Date.now() });
  const probe = window as unknown as Record<string, unknown>;
  probe.__feedHistory = {
    server: feedHistoryServer,
    pages: () => queryClient.getQueryData<HistoryData>(historyKeys.list())?.pages.length ?? 0,
    refetch: () => queryClient.refetchQueries({ queryKey: historyKeys.list(), exact: true }),
    // New work arriving at the newest end, the way the stream inserts it.
    arrive: () => {
      const data = queryClient.getQueryData<HistoryData>(historyKeys.list());
      const first = data?.pages[0];
      if (!data || !first) return;
      feedHistoryServer.total += 1;
      const newest = first.items[0];
      const arrival = { ...feedHistoryBatch(0), id: `batch-arrival-${String(feedHistoryServer.total)}`, prompt: `Arrival ${String(feedHistoryServer.total)}`, createdAt: (newest?.createdAt ?? 0) + 1 };
      queryClient.setQueryData<HistoryData>(historyKeys.list(), { ...data, pages: [{ ...first, items: [arrival, ...first.items] }, ...data.pages.slice(1)] });
    },
  };
}

function FeedHistoryCase() {
  const history = useHistory(APP_VIEW_UNSORTED, '');
  const modelById = new Map([[MODEL.id, MODEL]]);
  document.documentElement.style.setProperty('--composer-top', '150px');
  return (
    <div style={{ position: 'fixed', inset: 0, paddingLeft: 248, display: 'flex', flexDirection: 'column' }}>
      <div style={{ flex: 1, minHeight: 0 }}>
        <Canvas
          batches={history.batches}
          modelById={modelById}
          collections={[]}
          activeView={APP_VIEW_UNSORTED}
          hasNextPage={history.hasNextPage}
          isFetchingNextPage={history.isFetchingNextPage}
          isFetchNextPageError={history.isFetchNextPageError}
          isLoading={history.isLoading}
          error={history.isError ? 'History unavailable' : null}
          onLoadMore={() => { void history.fetchNextPage({ cancelRefetch: false }); }}
          onRetry={() => { void history.refetch(); }}
          onBatchAction={() => undefined}
          promptsEnabled={false}
          onTileAction={() => undefined}
          onOpenTile={() => undefined}
          q=""
        />
      </div>
      <div id="composer" style={{ position: 'absolute', left: 248, right: 0, bottom: 0, height: 150, background: '#101010', borderTop: '1px solid #333' }} />
    </div>
  );
}

/* PromptPicker on a phone: the picker is a bottom sheet and each axis opens its
   own sheet portalled to <body>, stacked over the picker's backdrop. The specs
   assert that pinning a value inside that nested sheet leaves the picker open. */
const PROMPT_LIBRARY = {
  templates: [{
    id: 'tpl-1',
    name: 'Harness template',
    body: 'a {{var::mood}} portrait in {{var::place}}',
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
  }],
  variableLists: [
    {
      id: 'list-mood',
      name: 'mood',
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
      options: ['serene', 'brooding', 'playful'].map((value, i) => ({
        id: `mood-${i}`, listId: 'list-mood', value, tagIds: [], sortOrder: i, weight: 1,
      })),
    },
    {
      id: 'list-place',
      name: 'place',
      sortOrder: 1,
      createdAt: 1,
      updatedAt: 1,
      options: ['a rooftop', 'a stairwell', 'a greenhouse'].map((value, i) => ({
        id: `place-${i}`, listId: 'list-place', value, tagIds: [], sortOrder: i, weight: 1,
      })),
    },
  ],
  dimensions: [],
};

function PromptPickerCase() {
  const [open, setOpen] = useState(true);
  // App-level chrome the picker relies on in production: the single global
  // Toast (queue-clear Undo) and the delegated tooltip lifecycle.
  useTooltipDismiss();
  useKeyboard(() => undefined);
  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <button type="button" id="reopen" onClick={() => { setOpen(true); }}>open picker</button>
      <output id="picker-state">{open ? 'open' : 'closed'}</output>
      <PromptPicker
        open={open}
        onClose={() => { setOpen(false); }}
        modelOptions={[{ value: MODEL.id, label: MODEL.name }]}
        modelId={MODEL.id}
      />
      <Toast />
    </div>
  );
}

/* The Prompt Library view on its seeded library (no API): the phone editor
   specs assert the one-row head, the tab strip and option-row layout. */
function LibraryCase() {
  useTooltipDismiss();
  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <PromptManager onBack={() => undefined} />
      <Toast />
    </div>
  );
}

/* The Prompt Library with a filled template to rework (template rework
   review, e2e/template-rework-review.spec.ts). The body is long enough to
   fold and carries every token kind the review keeps whole; the draft server
   answers a rework from the request's own `existingBody`, so its offsets are
   always right. `answer=none` answers with no changes (R7.1). */
const REWORK_BODY = [
  '{{ai-fill: Write two plain sentences about the quiet weight of an early winter morning, the hour when the street is still wet and the bakery windows are the only warm light for a block.}}',
  ' A {{var::mood}} portrait of a woman waiting on a tram platform in {{var::place}} while the city behind her is still half asleep, shutters down, a single cyclist crossing the far end of the street.',
  ' The light is soft and grey, falling evenly across her plain wool coat and the paper cup she holds in both hands.',
  ' She leans on a cold railing and waits.',
  '\nShot on {{random::35mm::50mm}} film with a shallow depth of field.',
  ' The overall feeling should be calm and slightly nostalgic, like a photograph found years later in a drawer, with muted colours, gentle grain and nothing in the frame that pulls attention away from her face or from the quiet stillness of the moment that surrounds her.',
].join('');

const REWORK_LIBRARY = {
  ...PROMPT_LIBRARY,
  templates: [{ id: 'tpl-rework', name: 'Tram platform portrait', body: REWORK_BODY, sortOrder: 0, createdAt: 1, updatedAt: 1 }],
  variableLists: [
    ...PROMPT_LIBRARY.variableLists,
    {
      id: 'list-outfit',
      name: 'outfit',
      sortOrder: 2,
      createdAt: 1,
      updatedAt: 1,
      options: ['a camel overcoat', 'a black parka'].map((value, i) => ({
        id: `outfit-${i}`, listId: 'list-outfit', value, tagIds: [], sortOrder: i, weight: 1,
      })),
    },
  ],
};

const REWORK_TEXT_MODELS: TextModelsResponse = {
  models: [{ id: 'kimi', displayName: 'Kimi K3', providerName: 'CLIProxyAPI', vision: true, reasoningLevels: ['low', 'high'], status: 'available' }],
  tasks: TEXT_USER_TASKS.map((task) => ({ task, effectiveModelId: 'kimi' })),
  defaults: { default: 'kimi', byTask: {} },
  writers: {},
  lockedWriters: [],
};

/** The rework's operations, each found in the base by `indexOf`: `within`
 *  (default `find`) holds `find` and narrows the search; an insertion,
 *  `find: ''`, lands at the end of `within`. */
const REWORK_EDITS: readonly { within?: string; find: string; replace: string; why: string }[] = [
  { within: 'The light is soft', find: 'soft', replace: 'low', why: 'Moodier light, as you asked.' },
  { find: 'her plain wool coat', replace: '{{var::outfit}}', why: 'Moves the outfit into a variable list.' },
  { within: 'and waits', find: '', replace: ' for the first tram of the day', why: 'Gives her a reason to wait.' },
  {
    find: 'The overall feeling should be calm and slightly nostalgic, like a photograph found years later in a drawer, with muted colours, gentle grain and nothing in the frame that pulls attention away from her face or from the quiet stillness of the moment that surrounds her.',
    replace: 'Let the frame stay hard and honest: tungsten spill from a kiosk, wet asphalt throwing back streaks of amber, breath hanging in cold air, commuters blurred into motion while she alone stays sharp, tired and unbothered.',
    why: 'A darker close that matches the new light.',
  },
];

function reworkAnswer(base: string, none: boolean): DraftTemplateResponse {
  const changes: TemplateChange[] = [];
  if (!none) {
    for (const edit of REWORK_EDITS) {
      const anchor = edit.within ?? edit.find;
      const within = base.indexOf(anchor);
      if (within < 0) continue;
      const start = within + (edit.find === '' ? anchor.length : anchor.indexOf(edit.find));
      changes.push({ id: changes.length, start, end: start + edit.find.length, replace: edit.replace, why: edit.why });
    }
  }
  return {
    kind: 'changes',
    baseLength: base.length,
    changes,
    unplaced: none ? [] : [{ find: 'a red umbrella', replace: 'a black umbrella', why: 'Keeps the palette dark.', reason: 'missing' }],
    summary: none ? 'The template already reads the way you asked.' : 'Made the light moodier and moved the outfit into a list.',
    warnings: [],
  };
}

function installReworkServer(): void {
  const none = new URLSearchParams(window.location.search).get('answer') === 'none';
  const original = window.fetch.bind(window);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const serve = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.href);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.pathname === '/api/text-models' && method === 'GET') return json(REWORK_TEXT_MODELS);
    // Not a text-provider admin: the gate reads a 404 as "no".
    if (url.pathname === '/api/text-providers') return json({ error: 'Not found' }, 404);
    if (url.pathname === '/api/prompts' && method === 'GET') return json(REWORK_LIBRARY);
    if (url.pathname === '/api/prompts/library-diagnosis' && method === 'POST') {
      return json({
        templates: REWORK_LIBRARY.templates.map(({ name }) => ({ templateName: name, satisfiable: true })),
        librarySnapshotHash: 'rework-library', templatesDigest: 'rework-templates',
      } satisfies LibraryDiagnosisResponse);
    }
    if (url.pathname === '/api/prompts/library-coverage' && method === 'POST') {
      return json({
        untaggedByList: [], lowCoverageLists: [], orphanTags: [], missingDimensions: [],
        librarySnapshotHash: 'rework-library', templatesDigest: 'rework-templates',
      } satisfies LibraryCoverageResponse);
    }
    if (url.pathname === '/api/prompts/templates/draft' && method === 'POST') {
      const request = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as DraftTemplateRequest;
      const frame = `event: done\ndata: ${JSON.stringify(reworkAnswer(request.existingBody, none))}\n\n`;
      return new Response(frame, { headers: { 'Content-Type': 'text/event-stream' } });
    }
    return original(input, init);
  };
  window.fetch = Object.assign(serve, { preconnect: original.preconnect });
}

/* The Prompt Library with a populated variable list to draft on (list draft
   review, e2e/list-draft-review.spec.ts). The draft server answers from the
   request's own options, so its indexes always address the rows sent: a
   rework edits a value, reweights a row, removes the last row and adds two;
   Add options adds two; `answer=none` places nothing. One rework suggestion
   cannot be placed. */
const SCARF_VALUES = [
  'a red wool scarf',
  'a blue scarf',
  ...['a grey scarf', 'a cream scarf', 'a striped scarf', 'a checked scarf', 'a knitted scarf', 'a silk scarf', 'a long scarf',
    'a short scarf', 'a fringed scarf', 'a tartan scarf', 'a mustard scarf', 'a navy scarf'],
  'a pink scarf',
];

const LIST_DRAFT_LIBRARY = {
  ...PROMPT_LIBRARY,
  templates: [],
  variableLists: [{
    id: 'list-scarf',
    name: 'scarf',
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
    options: SCARF_VALUES.map((value, i) => ({ id: `scarf-${String(i)}`, listId: 'list-scarf', value, tagIds: [], sortOrder: i, weight: 1 })),
  }],
};

function listDraftAnswer(request: DraftVariableListRequest, none: boolean): DraftVariableListResponse {
  const baseCount = request.options.length;
  if (none) return { kind: 'changes', baseCount, changes: [], unplaced: [], summary: null };
  if (request.mode === 'extend') {
    return {
      kind: 'changes',
      baseCount,
      changes: [
        { id: 0, op: 'add', value: 'a green scarf', weight: 1, why: '' },
        { id: 1, op: 'add', value: 'a scarf with a tassel', weight: 3, why: '' },
      ],
      unplaced: [],
      summary: null,
    };
  }
  return {
    kind: 'changes',
    baseCount,
    changes: [
      { id: 0, op: 'edit', index: 0, value: 'a red silk scarf', weight: 1, why: 'Names a finer fabric, as you asked.' },
      { id: 1, op: 'edit', index: 1, value: request.options[1]?.value ?? '', weight: 5, why: 'Draws the plain colour more often.' },
      { id: 2, op: 'remove', index: baseCount - 1, why: 'Too close to the red one.' },
      { id: 3, op: 'add', value: 'a green scarf', weight: 1, why: 'Adds a colour the list lacks.' },
      { id: 4, op: 'add', value: 'a scarf with a tassel', weight: 3, why: 'A detail the list lacks, drawn a little more often.' },
    ],
    unplaced: [{ op: 'remove', find: 'a black scarf', value: null, weight: null, why: 'Too dark for the list.', reason: 'missing' }],
    summary: 'Named the fabrics, reweighted a colour and swapped a near-duplicate.',
  };
}

function installListDraftServer(): void {
  const none = new URLSearchParams(window.location.search).get('answer') === 'none';
  const original = window.fetch.bind(window);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const serve = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.href);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.pathname === '/api/text-models' && method === 'GET') return json(REWORK_TEXT_MODELS);
    if (url.pathname === '/api/text-providers') return json({ error: 'Not found' }, 404);
    if (url.pathname === '/api/prompts' && method === 'GET') return json(LIST_DRAFT_LIBRARY);
    if (url.pathname === '/api/prompts/lists/draft' && method === 'POST') {
      const request = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as DraftVariableListRequest;
      const frame = `event: done\ndata: ${JSON.stringify(listDraftAnswer(request, none))}\n\n`;
      return new Response(frame, { headers: { 'Content-Type': 'text/event-stream' } });
    }
    return original(input, init);
  };
  window.fetch = Object.assign(serve, { preconnect: original.preconnect });
}

/* The character-card dialog with its card-kind picker; `#card-submitted`
   echoes the last submit as `kind:direction`. */
function CharacterCardCase() {
  const [submitted, setSubmitted] = useState('');
  return (
    <>
      <output id="card-submitted">{submitted}</output>
      <CharacterCardDialog
        initial={{ direction: '', kind: 'subject' }}
        onSubmit={(direction, kind) => { setSubmitted(`${kind}:${direction}`); }}
        onCancel={() => undefined}
      />
    </>
  );
}

const I2V_MODEL: Model = {
  id: 'minimax-h3-i2v', name: 'MiniMax H3 I2V', backend: 'local', tag: 'video', latency: 'slow', pool: 'local',
  supportedRatios: ['16:9'], supportedDurations: [124, 243], defaultDuration: 124,
  supportsI2V: true, outputsVideo: true, concurrencyCapPerUser: 1, maxCountPerBatch: 1,
};
const I2V_MODELS = [I2V_MODEL];
const I2V_MODEL_MAP = new Map(I2V_MODELS.map((model) => [model.id, model]));

function FrontendI2VCase() {
  useKeyboard(() => undefined);
  const draft = useAtelierStore((state) => state.draft);
  const setDraft = useAtelierStore((state) => state.setDraft);
  return (
    <main>
      <h1>Composer keyboard regression</h1>
      <Composer models={I2V_MODELS} modelById={I2V_MODEL_MAP} prompt={draft.prompt} modelId={I2V_MODEL.id}
        ratio="16:9" count={1} durationFrames={124}
        onPromptChange={(prompt) => { setDraft({ prompt }); }} onModelChange={() => undefined}
        onRatioChange={() => undefined} onDurationChange={() => undefined} onCountChange={() => undefined} onSubmit={() => undefined} />
    </main>
  );
}

function FrontendSaveTemplateCase() {
  useKeyboard(() => undefined);
  return (
    <main>
      <h1>Template input regression</h1>
      <button type="button" onClick={() => { useAtelierStore.getState().openSaveTemplate('A fox near a pond'); }}>Open save template</button>
      <SaveTemplateDialog />
    </main>
  );
}

const REFRESH_DEEP_ID = '00000000-0000-4000-8000-000000000020';

function seedHistoryRefresh(queryClient: QueryClient): void {
  const now = Date.now();
  const data: HistoryData = {
    pages: Array.from({ length: 20 }, (_, index) => {
      const suffix = String(index + 1).padStart(12, '0');
      const active = index === 19;
      const batch: Batch = {
        ...BATCH,
        id: `00000000-0000-4000-8000-${suffix}`,
        prompt: `Polling page ${String(index + 1)}`,
        createdAt: now - index * 1000,
        startedAt: now,
        status: active ? 'running' : 'done',
        tiles: [active
          ? { id: `00000000-0000-4000-9000-${suffix}`, seed: 1, status: 'loading' }
          : { id: `00000000-0000-4000-9000-${suffix}`, seed: 1, status: 'done', url: '/img/polling-complete.png', ext: 'png', mime: 'image/png', completedAt: now }],
      };
      return { items: [batch], nextCursor: index === 19 ? null : `cursor-${String(index + 1)}` };
    }),
    pageParams: Array.from({ length: 20 }, (_, index) => index === 0 ? null : `cursor-${String(index)}`),
  };
  queryClient.setQueryData(historyKeys.list(), data, { updatedAt: now });
}

function FrontendHistoryRefreshCase() {
  const history = useHistory();
  const queryClient = useQueryClient();
  const cache = queryClient.getQueryData<HistoryData>(historyKeys.list());
  const deep = history.batches.find((batch) => batch.id === REFRESH_DEEP_ID);
  return (
    <main>
      <h1>Automatic history refresh regression</h1>
      <output data-testid="history-refresh-state" data-batch={JSON.stringify(deep)}>{history.isError ? 'error' : deep?.tiles[0]?.status ?? 'missing'}</output>
      {history.isError && <button type="button" onClick={() => { void history.refetch(); }}>Retry active history</button>}
      <output data-testid="history-refresh-pagination">{JSON.stringify({
        pageCount: cache?.pages.length,
        deepPage: cache?.pages.findIndex((page) => page.items.some((batch) => batch.id === REFRESH_DEEP_ID)),
        cursors: cache?.pages.map((page) => page.nextCursor),
        pageParams: cache?.pageParams,
      })}</output>
    </main>
  );
}

/* The load-more row in each of its states, side by side, so a spec can
   compare their footprints (layout stability: no state moves the feed). */
function InfiniteStatusCase() {
  const states = {
    idle: { hasNextPage: true, isFetchingNextPage: false, isFetchNextPageError: false },
    loading: { hasNextPage: true, isFetchingNextPage: true, isFetchNextPageError: false },
    error: { hasNextPage: true, isFetchingNextPage: false, isFetchNextPageError: true },
    end: { hasNextPage: false, isFetchingNextPage: false, isFetchNextPageError: false },
  } as const;
  return (
    <main style={{ display: 'flex', alignItems: 'flex-start', gap: 24 }}>
      {Object.entries(states).map(([name, state]) => (
        <div key={name} data-infinite-state={name} style={{ width: 220 }}>
          <InfiniteStatus {...state} fetchNextPage={() => undefined} itemCount={12} endLabel="Start, 12 batches" />
        </div>
      ))}
    </main>
  );
}

const kase = new URLSearchParams(window.location.search).get('case');
const root = document.getElementById('harness');
const CASES: Record<string, () => React.JSX.Element> = {
  'motion-dialog': MotionDialogCase,
  'tall-dialog': TallDialogCase,
  'tile-actions': TileActionsCase,
  moderation: ModerationCase,
  menu: MenuCase,
  feed: FeedCase,
  'feed-lightbox': FeedLightboxCase,
  plate: PlateCase,
  'phone-feed': PhoneFeedCase,
  'feed-history': FeedHistoryCase,
  picker: PromptPickerCase,
  library: LibraryCase,
  'library-rework': LibraryCase,
  'library-list-draft': LibraryCase,
  edit: EditActionsCase,
  'character-card': CharacterCardCase,
  'frontend-i2v': FrontendI2VCase,
  'frontend-save-template': FrontendSaveTemplateCase,
  'frontend-history-refresh': FrontendHistoryRefreshCase,
  'infinite-status': InfiniteStatusCase,
};
const Case = (kase === null ? undefined : CASES[kase]) ?? DialogCase;
const NEEDS_QUERY_CLIENT = new Set(['feed', 'feed-lightbox', 'feed-history', 'tile-actions', 'plate', 'phone-feed', 'picker', 'library', 'library-rework', 'library-list-draft', 'edit', 'frontend-i2v', 'frontend-save-template', 'frontend-history-refresh']);
if (root) {
  const queryClient = new QueryClient();
  if (kase === 'frontend-i2v' || kase === 'frontend-save-template' || kase === 'frontend-history-refresh') useAtelierStore.setState(initialAtelierState, true);
  if (kase === 'frontend-history-refresh') seedHistoryRefresh(queryClient);
  if (kase === 'feed-history') installFeedHistoryServer(queryClient);
  if (kase === 'frontend-i2v') {
    // `source=1` opens the composer on a chosen source still (touch-floor specs).
    const withSource = new URLSearchParams(window.location.search).get('source') === '1';
    useAtelierStore.getState().setDraft({
      modelId: I2V_MODEL.id,
      motionPrompt: 'Slow camera orbit',
      ...(withSource ? { i2vSourceUploadId: '00000000-0000-4000-8000-0000000000aa' } : {}),
    });
    useAtelierStore.getState().setComposerExpanded(withSource);
  }
  // The picker reads its library through TanStack Query; seeding the cache is
  // how the harness stays API-free.
  if (kase === 'picker' || kase === 'library') queryClient.setQueryData(promptKeys.library(), PROMPT_LIBRARY);
  if (kase === 'library-rework') {
    installReworkServer();
    queryClient.setQueryData(promptKeys.library(), REWORK_LIBRARY);
  }
  if (kase === 'library-list-draft') {
    installListDraftServer();
    queryClient.setQueryData(promptKeys.library(), LIST_DRAFT_LIBRARY);
    useAtelierStore.getState().setPromptManagerTab('lists');
  }
  const tree = kase !== null && NEEDS_QUERY_CLIENT.has(kase)
    ? <QueryClientProvider client={queryClient}><Case /></QueryClientProvider>
    : <Case />;
  // `strict=1` renders under StrictMode, as the production entry does
  // (src/main.tsx): effects run twice on mount there.
  createRoot(root).render(new URLSearchParams(window.location.search).get('strict') === '1' ? <StrictMode>{tree}</StrictMode> : tree);
}
