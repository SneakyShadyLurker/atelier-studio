import React, { useEffect, useState } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { createRoot } from 'react-dom/client';
import { prepareQueueLiveRegion } from './lib/queueLiveAnnouncer';
import { flushSync } from 'react-dom';
import App from './App';
import { bootstrapSession, fetchSession } from './api/session';
import { collectionKeys, collectionListOpts } from './api/collections';
import { historyKeys, historyOpts } from './api/history';
import { modelKeys, modelsOpts } from './api/models';
import { promptKeys } from './api/prompts';
import { parseUrlState } from './store/urlState';
import { ErrorBoundary } from './components/ErrorBoundary';
import { createHistoryBroadcastMutationCache } from './hooks/broadcastHistory';
import { installHistoryRetention } from './hooks/historyRetention';
import {
  createIDBPersister,
  hasPreparedPersistedClient,
  PERSIST_CACHE_VERSION,
  preparePersistenceScope,
  shouldDehydrateQuery,
} from './lib/persister';
import { createPreloadErrorHandler } from './lib/preloadRecovery';
import { reportRecoverableError } from './lib/recoverableError';
import { loadComposerPrefs, setComposerPrefsScope } from './lib/composerPrefs';
import { loadEnhanceMode } from './lib/enhanceMode';
import { installComposerPromptPersistence } from './lib/composerPrompt';
import { loadRollQueue, persistRollQueue, setRollQueueScope } from './lib/rollQueuePersist';
import { useAtelierStore } from './store/atelier';
import { isSessionLocked, onSessionScopeInvalidated } from './lib/sessionScope';
import './styles/global.css';

// Lazy so web-vitals (and its reporting code) splits off the entry chunk and
// loads independently on idle regardless of session or storage outcome.
const registerVitals = () => {
  void import('./lib/webVitals').then((m) => { m.startWebVitals(); });
};

const root = document.getElementById('root');
// Mutations must never auto-retry: a retried /generate or /uploads would
// double-charge the upstream provider and double-reserve server concurrency
// slots. Make the no-retry contract explicit rather than relying on the
// TanStack v5 library default (matches all test harnesses).
// A failed lazy chunk (redeploy skew or a dropped network) reloads only when no
// in-memory draft would be lost; otherwise it offers the reload. See
// lib/preloadRecovery.ts.
window.addEventListener('vite:preloadError', createPreloadErrorHandler());

if (!root) {
  throw new Error('Missing #root mount node');
}

interface ReadyRuntime {
  readonly queryClient: QueryClient;
  readonly persister: ReturnType<typeof createIDBPersister>;
  readonly bootStartedAt: number;
}

function SessionScopedApp() {
  const [attempt, setAttempt] = useState(0);
  const [runtime, setRuntime] = useState<ReadyRuntime | null>(null);
  const [error, setError] = useState(false);
  const retry = () => {
    if (isSessionLocked()) {
      window.location.reload();
      return;
    }
    setRuntime(null);
    setError(false);
    setAttempt((value) => value + 1);
  };

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    let ready: ReadyRuntime | undefined;
    let stopSavingPrompt: (() => void) | undefined;
    const unsubscribe = onSessionScopeInvalidated(() => {
      active = false;
      controller.abort();
      // Locking already stopped network and persistence. Remove the rendered
      // account before clearing its cache, then reload discards all singletons.
      flushSync(() => { setRuntime(null); setError(true); });
      ready?.queryClient.clear();
    });
    const checkSession = () => {
      if (ready && !isSessionLocked()) void fetchSession(controller.signal).catch(() => undefined);
    };
    window.addEventListener('focus', checkSession);
    const bootStartedAt = Date.now();
    const isInactive = () => !active || isSessionLocked();
    void bootstrapSession(controller.signal).then(async ({ cacheScope }) => {
      if (isInactive()) return;
      const queryClient = new QueryClient({
        defaultOptions: { mutations: { retry: false } },
        mutationCache: createHistoryBroadcastMutationCache(),
      });
      // History scopes the reader leaves keep only their newest pages.
      installHistoryRetention(queryClient);
      // Models are never persisted (live availability), so starting /models in
      // parallel with IDB prep cannot conflict with hydration or revert state.
      void queryClient.query(modelsOpts()).catch(() => undefined);

      await preparePersistenceScope(cacheScope);
      if (isInactive()) return;
      const hasCached = await hasPreparedPersistedClient(cacheScope);
      if (isInactive()) return;
      // Only start persistable queries ahead of mount on an uncached cold boot.
      // When IndexedDB holds persisted pages/collections, PersistQueryClientProvider
      // must hydrate first so cancelQueries revert states and multi-page history
      // stay intact before onSuccess revalidates them.
      if (!hasCached) {
        void queryClient.query(collectionListOpts()).catch(() => undefined);
        const initialRoute = parseUrlState(new URLSearchParams(window.location.search));
        if (initialRoute.view.kind === 'unsorted' || initialRoute.view.kind === 'pinned') {
          void queryClient.infiniteQuery(historyOpts(initialRoute.view, initialRoute.q)).catch(() => undefined);
        }
      }
      setRollQueueScope(cacheScope);
      useAtelierStore.getState().hydrateRollQueue(loadRollQueue());
      persistRollQueue(useAtelierStore.getState().draft.rollQueue);
      setComposerPrefsScope(cacheScope);
      useAtelierStore.getState().hydrateComposerPrefs(loadComposerPrefs());
      useAtelierStore.setState({ enhanceMode: loadEnhanceMode() });
      stopSavingPrompt = installComposerPromptPersistence();
      ready = {
        queryClient,
        persister: createIDBPersister(cacheScope),
        bootStartedAt,
      };
      setRuntime(ready);
    }).catch(() => { if (active) setError(true); });
    return () => {
      active = false;
      controller.abort();
      unsubscribe();
      stopSavingPrompt?.();
      window.removeEventListener('focus', checkSession);
    };
  }, [attempt]);

  if (!runtime) {
    return (
      <main className="bootstrapState" role="status" aria-live="polite">
        <span className="bootstrapMark" aria-hidden="true" />
        <h1>{error ? (isSessionLocked() ? 'Session changed' : 'Atelier unavailable') : 'Opening Atelier…'}</h1>
        {error && <button type="button" onClick={retry}>{isSessionLocked() ? 'Reload' : 'Retry'}</button>}
      </main>
    );
  }

  const { queryClient, persister, bootStartedAt } = runtime;
  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{
        persister,
        maxAge: 5 * 60 * 1000,
        buster: PERSIST_CACHE_VERSION,
        dehydrateOptions: { shouldDehydrateQuery },
      }}
      onSuccess={() => {
        // Revalidate hydrated cache entries that are not already refreshing
        // from the cold-boot prefetches above.
        const needsRevalidate = (query: { state: { fetchStatus: string; dataUpdatedAt: number } }) =>
          query.state.fetchStatus !== 'fetching' && query.state.dataUpdatedAt < bootStartedAt;
        void queryClient.invalidateQueries({ queryKey: historyKeys.all(), predicate: needsRevalidate });
        void queryClient.invalidateQueries({ queryKey: collectionKeys.all(), predicate: needsRevalidate });
        void queryClient.invalidateQueries({ queryKey: modelKeys.all(), predicate: needsRevalidate });
        void queryClient.invalidateQueries({ queryKey: promptKeys.all(), predicate: needsRevalidate });
      }}
    >
      <App />
      {import.meta.env.DEV && <ReactQueryDevtools initialIsOpen={false} />}
    </PersistQueryClientProvider>
  );
}

prepareQueueLiveRegion();
createRoot(root, { onRecoverableError: reportRecoverableError }).render(
  <React.StrictMode>
    <ErrorBoundary>
      <SessionScopedApp />
    </ErrorBoundary>
  </React.StrictMode>,
);

if ('requestIdleCallback' in window) {
  window.requestIdleCallback(registerVitals);
} else {
  setTimeout(registerVitals, 0);
}
