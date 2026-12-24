import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import App from '../../src/App';
import { batches, installOfflineResponses } from './fixture';
import { historyKeys, type HistoryData } from '../../src/api/history';
import { removeBatchFromCache, updateBatchStatus, updateBatchTile, upsertNewBatch } from '../../src/hooks/historyCache';
import { useAtelierStore } from '../../src/store/atelier';
import '../../src/styles/global.css';

if (!import.meta.env.DEV) throw new Error('Studio preview is dev-only');
const studioParams = new URLSearchParams(window.location.search);
// Keep historical studio scenarios explicit. The fresh-profile lane mounts
// App without seeding a preference. Preserve a choice across reloads.
if (!studioParams.has('defaultLook')) {
  try {
    if (localStorage.getItem('atelier.ui') === null) localStorage.setItem('atelier.ui', 'classic');
  } catch {
    // The blocked-storage scenario exercises the real startup fallback.
  }
}
const benchmark = studioParams.get('stripBench') === '1' ? await import('../zoetrope/liveHistory') : null;
const generatedRows = installOfflineResponses(studioParams, await benchmark?.liveHistory());
if (studioParams.get('toast') === '1') {
  // `toastMs` shortens the Undo toast's life for the timer-pause specs.
  const toastMs = Number(studioParams.get('toastMs') ?? 60_000);
  useAtelierStore.getState().addToast('Preview ready', 'success', toastMs, { label: 'Undo', onClick: () => undefined });
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing preview root');
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
benchmark?.inspectLoaded(queryClient);
// On-demand SSE-equivalent cache writes, isolated to the modal motion fixture.
// Unlike generateFinish's timer, these can land precisely while a modal is open.
declare global {
  interface Window {
    __studioMotion?: {
      insert: (id: string, ahead?: number, fields?: { ratio?: '16:9'; prompt?: string }) => void;
      complete: (id: string, media?: { url: string; thumbUrl?: string }) => void;
      fail: (id: string, refused?: boolean) => void;
      remove: (id: string) => void;
    };
  }
}
if (studioParams.get('modalMotion') === '1') {
  const source = batches[3];
  const image = source?.tiles[0];
  if (!source || image?.status !== 'done') throw new Error('Missing motion fixture batch');
  // The pending-batch poll must see the same synthetic stream as the UI.
  const publish = (id: string) => {
    const data = queryClient.getQueryData<HistoryData>(historyKeys.list());
    const row = data?.pages.flatMap(page => page.items).find(batch => batch.id === id);
    if (row) generatedRows.set(id, row);
  };
  window.__studioMotion = {
    insert(id, ahead, fields) {
      upsertNewBatch(queryClient, historyKeys.list(), {
        ...source, ...fields, id, createdAt: Date.now(),
        ...(ahead === undefined ? { status: 'running' as const } : { status: 'queued' as const, queueLengthAhead: ahead }),
        tiles: [{ id: `${id}-tile`, status: 'loading', seed: 1 }],
      });
      publish(id);
    },
    fail(id, refused) {
      updateBatchTile(queryClient, historyKeys.list(), id, {
        id: `${id}-tile`, seed: 1, status: 'failed', completedAt: Date.now(),
        error: refused ? 'content-policy violation' : 'timed out',
        ...(refused && studioParams.get('moderation') === '1' ? {
          moderation: { reason: 'graphic-violence' as const, target: 'text' as const },
        } : {}),
      });
      updateBatchStatus(queryClient, historyKeys.list(), id, { status: 'done' });
      publish(id);
    },
    complete(id, media) {
      useAtelierStore.getState().clearTilePreview(`${id}-tile`);
      updateBatchTile(queryClient, historyKeys.list(), id, {
        ...image, ...media, id: `${id}-tile`, status: 'done', completedAt: Date.now(),
      });
      updateBatchStatus(queryClient, historyKeys.list(), id, { status: 'done' });
      publish(id);
    },
    // A batch leaving reshapes the feed, so it runs as a view transition;
    // an insert or a completion commits without one (lib/feedMotion).
    remove(id) {
      generatedRows.delete(id);
      removeBatchFromCache(queryClient, historyKeys.list(), id);
    },
  };
}
createRoot(root).render(
  <QueryClientProvider client={queryClient}>
    <App />
  </QueryClientProvider>,
);
