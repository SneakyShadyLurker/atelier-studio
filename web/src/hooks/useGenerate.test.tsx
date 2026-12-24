import type { Batch, GenerateRequest, Model } from '@atelier/shared';
import { InfiniteQueryObserver, onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, mock, test } from 'bun:test';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { historyKeys, historyOpts } from '../api/history';
import { modelKeys } from '../api/models';
import { buildHistoricalRequest } from '../lib/historicalGeneration';
import { resetAnnouncedBatchesForTests } from '../lib/queueLiveAnnouncer';
import { useAtelierStore } from '../store/atelier';
import { emitHistoryCancel, MY_TAB_ID, resetBroadcastForTests } from './broadcastHistory';
import { HISTORY_WRITE_MUTATION_KEY } from './historyWrites';
import { getBatch, registerBatch, resetInFlightForTests } from './inFlightBatches';
import { resetCancelTombstones, type HistoryData } from './historyCache';
import { useGenerate } from './useGenerate';
import { markDrainOwned } from '../lib/drainOwnership';
import { flushQueryNotifications } from '../../test/fixtures/queryNotifications';

const originalFetch = globalThis.fetch;
const originalBroadcastChannel = window.BroadcastChannel;

const models: readonly Model[] = [
  {
    id: 'gemini-3-pro-image-preview',
    name: 'Nano Banana Pro',
    backend: 'cloud',
    tag: 'google',
    latency: 'medium',
    supportedRatios: ['1:1', '4:5', '16:9', '9:16'],
    requiresKey: { provider: 'google' },
    pool: 'byok',
      concurrencyCapPerUser: 4,
      maxCountPerBatch: 4,
  },
];

const sharedModel: Model = {
  id: 'mock-slow',
  name: 'Mock Slow',
  backend: 'local',
  tag: 'dev',
  latency: 'slow',
  supportedRatios: ['1:1'],
  pool: 'shared',
  concurrencyCapPerUser: 4,
  maxCountPerBatch: 4,
};

const allModelsById: ReadonlyMap<string, Model> = new Map(
  [...models, sharedModel].map((model) => [model.id, model]),
);

function wrapper(client: QueryClient) {
  return function TestWrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

class MockChannel {
  static listeners = new Set<(event: MessageEvent) => void>();

  postMessage(message: unknown): void {
    for (const listener of MockChannel.listeners) {
      listener({ data: message } as MessageEvent);
    }
  }

  addEventListener(_type: 'message', listener: (event: MessageEvent) => void): void {
    MockChannel.listeners.add(listener);
  }

  removeEventListener(_type: 'message', listener: (event: MessageEvent) => void): void {
    MockChannel.listeners.delete(listener);
  }

  close(): void {
    return undefined;
  }
}

function setBroadcastChannel(value: typeof BroadcastChannel | undefined): void {
  Object.defineProperty(window, 'BroadcastChannel', {
    configurable: true,
    writable: true,
    value,
  });
}

afterEach(async () => {
  // A settled generation notifies its TanStack observers one tick later; land
  // that inside act before tearing down.
  await act(async () => { await flushQueryNotifications(); });
  globalThis.fetch = originalFetch;
  mock.restore();
  resetBroadcastForTests();
  resetInFlightForTests();
  resetAnnouncedBatchesForTests();
  resetCancelTombstones();
  MockChannel.listeners.clear();
  setBroadcastChannel(originalBroadcastChannel);
  useAtelierStore.setState({
    byokOpen: false,
    draining: false,
    toasts: [],
    draft: { prompt: '', modelId: '', ratio: '1:1', durationFrames: null, count: 2, refImages: [], rollQueue: [] },
  });
  useAtelierStore.getState().clearFollowAnchor();
  document.querySelector('[data-atelier-queue-live]')?.remove();
});

describe('useGenerate cross-tab cancel handling', () => {
  test('aborts an in-flight generate request on unmount before the batch event arrives', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    let capturedSignal: AbortSignal | undefined;
    globalThis.fetch = mock((_input: RequestInfo | URL, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        capturedSignal?.addEventListener('abort', () => {
          reject(capturedSignal?.reason instanceof Error ? capturedSignal.reason : new DOMException('aborted', 'AbortError'));
        }, { once: true });
      });
    }) as unknown as typeof fetch;

    const { result, unmount } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
    const pending = result.current.generate({
      prompt: 'make an image',
      modelId: 'mock-slow',
      ratio: '1:1',
      count: 1,
    }).catch(() => undefined);
    await waitFor(() => {
      expect(capturedSignal).toBeDefined();
    });

    unmount();

    await waitFor(() => {
      expect(capturedSignal?.aborted).toBe(true);
    });
    await pending;
  });

  test('aborts the owning SSE controller when a sibling tab broadcasts cancel', async () => {
    setBroadcastChannel(MockChannel as never);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const invalidateQueries = mock(() => Promise.resolve());
    client.invalidateQueries = invalidateQueries;
    const controller = new AbortController();
    registerBatch('batch-cross-tab-cancel', controller);

    renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
    emitHistoryCancel('batch-cross-tab-cancel', 'sibling-tab');

    await waitFor(() => {
      expect(controller.signal.aborted).toBe(true);
    });
    expect(controller.signal.reason).toMatchObject({
      name: 'AbortError',
      message: 'canceled by sibling tab',
    });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: historyKeys.all() });
  });

  test('ignores cancel messages from this tab id', async () => {
    setBroadcastChannel(MockChannel as never);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const invalidateQueries = mock(() => Promise.resolve());
    client.invalidateQueries = invalidateQueries;
    const controller = new AbortController();
    registerBatch('batch-same-tab-cancel', controller);

    renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
    emitHistoryCancel('batch-same-tab-cancel', MY_TAB_ID);

    await Promise.resolve();
    expect(controller.signal.aborted).toBe(false);
    expect(invalidateQueries).not.toHaveBeenCalled();
  });
});

describe('useGenerate BYOK gate', () => {
  test('opens BYOK and does not call generate when cached model requires a key', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    client.setQueryData(modelKeys.list(), models);
    const fetchMock = mock(() => Promise.resolve(new Response(null, { status: 500 })));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });

    let rejection: unknown;
    await act(async () => {
      try {
        await result.current.generate({
          prompt: 'make an image',
          modelId: 'gemini-3-pro-image-preview',
          ratio: '1:1',
          count: 1,
        });
      } catch (error) {
        rejection = error;
      }
    });

    expect(rejection).toMatchObject({ name: 'NeedsKeyError' });

    await waitFor(() => {
      expect(useAtelierStore.getState().byokOpen).toBe(true);
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(useAtelierStore.getState().toasts).toHaveLength(0);
  });

  test('opens BYOK without toast when server reports missing Google key', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const fetchMock = mock(() =>
      Promise.resolve(Response.json(
        { error: 'BYOK key required', code: 'NEEDS_GOOGLE_KEY' },
        { status: 400 },
      ))
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    // Stale client registry (no BYOK model in the map) so the client-side
    // requiresKey gate misses and the SERVER's NEEDS_GOOGLE_KEY 400 is the
    // path under test.
    const { result } = renderHook(() => useGenerate(new Map()), { wrapper: wrapper(client) });

    let rejection: unknown;
    await act(async () => {
      try {
        await result.current.generate({
          prompt: 'make an image',
          modelId: 'gemini-3-pro-image-preview',
          ratio: '1:1',
          count: 1,
        });
      } catch (error) {
        rejection = error;
      }
    });

    expect(rejection).toMatchObject({ name: 'ApiError', status: 400 });
    await waitFor(() => {
      expect(useAtelierStore.getState().byokOpen).toBe(true);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(useAtelierStore.getState().toasts).toHaveLength(0);
  });
});

describe('useGenerate queue-full copy', () => {
  test('suppresses a drain-owned QUEUE_FULL toast while preserving the rejection', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    client.setQueryData(modelKeys.list(), [sharedModel]);
    globalThis.fetch = mock(() =>
      Promise.resolve(Response.json(
        { error: 'queue full', code: 'QUEUE_FULL', retry_after_seconds: 1 },
        { status: 429 },
      ))
    ) as unknown as typeof fetch;
    useAtelierStore.setState({ draining: true, toasts: [] });

    const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
    const request = {
      prompt: 'make an image',
      modelId: 'mock-slow',
      ratio: '1:1',
      count: 1,
    } satisfies Parameters<typeof result.current.generate>[0];
    markDrainOwned(request);
    let rejection: unknown;
    await act(async () => {
      try {
        await result.current.generate(request);
      } catch (error) {
        rejection = error;
      }
    });

    expect(rejection).toMatchObject({ name: 'ApiError', status: 429 });
    expect(useAtelierStore.getState().toasts).toHaveLength(0);
    useAtelierStore.setState({ draining: false });
  });

  test('toasts a non-drain-owned QUEUE_FULL request while a drain is active', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    client.setQueryData(modelKeys.list(), [sharedModel]);
    globalThis.fetch = mock(() =>
      Promise.resolve(Response.json(
        { error: 'queue full', code: 'QUEUE_FULL', retry_after_seconds: 2 },
        { status: 429 },
      ))
    ) as unknown as typeof fetch;
    useAtelierStore.setState({ draining: true, toasts: [] });

    const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
    let rejection: unknown;
    await act(async () => {
      try {
        await result.current.generate({
          prompt: 'retry one failed tile',
          modelId: 'mock-slow',
          ratio: '1:1',
          count: 1,
        });
      } catch (error) {
        rejection = error;
      }
    });

    expect(rejection).toMatchObject({ name: 'ApiError', status: 429 });
    expect(useAtelierStore.getState().toasts[0]?.text).toBe('At capacity — try again in 2s');
  });

  test('uses structured retry-after copy for QUEUE_FULL 429s', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    client.setQueryData(modelKeys.list(), [sharedModel]);
    globalThis.fetch = mock(() =>
      Promise.resolve(Response.json(
        { error: 'queue full', code: 'QUEUE_FULL', reason: 'shared', retry_after_seconds: 5 },
        { status: 429 },
      ))
    ) as unknown as typeof fetch;

    const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });

    let rejection: unknown;
    await act(async () => {
      try {
        await result.current.generate({
          prompt: 'make an image',
          modelId: 'mock-slow',
          ratio: '1:1',
          count: 1,
        });
      } catch (error) {
        rejection = error;
      }
    });

    expect(rejection).toMatchObject({ name: 'ApiError', status: 429 });
    expect(useAtelierStore.getState().toasts[0]?.text).toBe('At capacity — try again in 5s');
  });
});

describe('useGenerate queue accounting', () => {
  test('counts a queued batch once and keeps it queued after stream truncation', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    client.setQueryData(modelKeys.list(), [sharedModel]);
    const batchId = '00000000-0000-4000-8000-000000000901';
    const fetchMock = mock((input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input), 'http://local');
      if (url.pathname === '/api/generate') {
        return Promise.resolve(Response.json({
          batchId,
          status: 'queued',
          pool: 'shared',
          queueLengthAhead: 0,
          tiles: [
            { tileId: 't1', tileIndex: 0, seed: 1 },
            { tileId: 't2', tileIndex: 1, seed: 2 },
            { tileId: 't3', tileIndex: 2, seed: 3 },
            { tileId: 't4', tileIndex: 3, seed: 4 },
          ],
        }, { status: 201 }));
      }
      if (url.pathname === `/api/batches/${batchId}/events`) {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(
              `event: batch\ndata: ${JSON.stringify({
                batchId,
                status: 'queued',
                createdAt: 1_700_000_000_000,
                queueLengthAhead: 0,
                tiles: [
                  { tileId: 't1', tileIndex: 0, seed: 1 },
                  { tileId: 't2', tileIndex: 1, seed: 2 },
                  { tileId: 't3', tileIndex: 2, seed: 3 },
                  { tileId: 't4', tileIndex: 3, seed: 4 },
                ],
              })}\n\n`,
            ));
            controller.close();
          },
        });
        return Promise.resolve(new Response(stream, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        }));
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });

    let rejection: unknown;
    await act(async () => {
      try {
        await result.current.generate({
        prompt: 'make an image',
        modelId: 'mock-slow',
        ratio: '1:1',
        count: 4,
        });
      } catch (error) {
        rejection = error;
      }
    });

    expect(rejection).toMatchObject({ name: 'StreamTruncatedError' });
    const data = client.getQueryData<{ pages: readonly { items: readonly { id: string; status?: string }[] }[] }>(['history', { view: { kind: 'unsorted' }, q: '' }]);
    expect(data?.pages[0]?.items[0]?.status).toBe('queued');
  });

  test('announces queued generation start when the queue event arrives', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    client.setQueryData(modelKeys.list(), [sharedModel]);
    const batchId = '00000000-0000-4000-8000-000000000902';
    globalThis.fetch = mock((input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input), 'http://local');
      if (url.pathname === '/api/generate') {
        return Promise.resolve(Response.json({
          batchId,
          status: 'queued',
          pool: 'shared',
          queueLengthAhead: 0,
          tiles: [{ tileId: 't1', tileIndex: 0, seed: 1 }],
        }, { status: 201 }));
      }
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const encoder = new TextEncoder();
          controller.enqueue(encoder.encode(`event: batch\ndata: ${JSON.stringify({
            batchId,
            status: 'queued',
            createdAt: 1_700_000_000_000,
            queueLengthAhead: 0,
            tiles: [{ tileId: 't1', tileIndex: 0, seed: 1 }],
          })}\n\n`));
          controller.enqueue(encoder.encode(`event: queue\ndata: ${JSON.stringify({ batchId, status: 'running' })}\n\n`));
          controller.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify({ batchId })}\n\n`));
          controller.close();
        },
      });
      return Promise.resolve(new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      }));
    }) as unknown as typeof fetch;

    const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
    await act(async () => {
      await result.current.generate({
        prompt: 'make an image',
        modelId: 'mock-slow',
        ratio: '1:1',
        count: 1,
      });
    });

    expect(document.querySelector('[data-atelier-queue-live]')?.textContent).toContain('Generation started for Mock Slow');
  });

  test('announces completion in the page-level region even with no batch row mounted', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    client.setQueryData(modelKeys.list(), [sharedModel]);
    const batchId = '00000000-0000-4000-8000-000000000903';
    globalThis.fetch = mock((input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input), 'http://local');
      if (url.pathname === '/api/generate') {
        return Promise.resolve(Response.json({ batchId, status: 'running', pool: 'shared', tiles: [{ tileId: 't1', tileIndex: 0, seed: 1 }, { tileId: 't2', tileIndex: 1, seed: 2 }] }, { status: 201 }));
      }
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const encoder = new TextEncoder();
          controller.enqueue(encoder.encode(`event: batch\ndata: ${JSON.stringify({
            batchId, status: 'running', createdAt: 1_700_000_000_000,
            tiles: [{ tileId: 't1', tileIndex: 0, seed: 1 }, { tileId: 't2', tileIndex: 1, seed: 2 }],
          })}\n\n`));
          controller.enqueue(encoder.encode(`event: tile\ndata: ${JSON.stringify({
            tileId: 't1', tileIndex: 0, status: 'done', url: '/api/img/t1', ext: 'png', mime: 'image/png', completedAt: 100,
          })}\n\n`));
          controller.enqueue(encoder.encode(`event: tile\ndata: ${JSON.stringify({
            tileId: 't2', tileIndex: 1, status: 'done', url: '/api/img/t2', ext: 'png', mime: 'image/png', completedAt: 200,
          })}\n\n`));
          controller.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify({ batchId })}\n\n`));
          controller.close();
        },
      });
      return Promise.resolve(new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    }) as unknown as typeof fetch;

    const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
    await act(async () => {
      await result.current.generate({ prompt: 'make an image', modelId: 'mock-slow', ratio: '1:1', count: 2 });
    });

    expect(document.querySelector('[data-atelier-queue-live]')?.textContent).toBe('2 images ready');
  });

  test('SSE batch event follows the new batch', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    client.setQueryData(modelKeys.list(), [sharedModel]);
    const batchId = '00000000-0000-4000-8000-000000000902';
    globalThis.fetch = mock((input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input), 'http://local');
      if (url.pathname === '/api/generate') {
        return Promise.resolve(Response.json({
          batchId,
          status: 'queued',
          pool: 'shared',
          queueLengthAhead: 0,
          tiles: [{ tileId: 't1', tileIndex: 0, seed: 1 }],
        }, { status: 201 }));
      }
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const encoder = new TextEncoder();
          controller.enqueue(encoder.encode(`event: batch\ndata: ${JSON.stringify({
            batchId,
            status: 'queued',
            createdAt: 1_700_000_000_000,
            queueLengthAhead: 0,
            tiles: [{ tileId: 't1', tileIndex: 0, seed: 1 }],
          })}\n\n`));
          controller.enqueue(encoder.encode(`event: queue\ndata: ${JSON.stringify({ batchId, status: 'running' })}\n\n`));
          controller.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify({ batchId })}\n\n`));
          controller.close();
        },
      });
      return Promise.resolve(new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      }));
    }) as unknown as typeof fetch;

    const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
    await act(async () => {
      await result.current.generate({
        prompt: 'make an image',
        modelId: 'mock-slow',
        ratio: '1:1',
        count: 1,
      });
    });

    expect(useAtelierStore.getState().followAnchorId).toBe(batchId);
  });
});

describe('useGenerate accepted batch identity', () => {
  const request = {
    prompt: 'make an image',
    modelId: 'mock-slow',
    ratio: '1:1',
    count: 1,
  } satisfies GenerateRequest;

  function acceptedThen(batchId: string, events: () => Response): { posts: unknown[] } {
    const posts: unknown[] = [];
    globalThis.fetch = mock((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input), 'http://local');
      if (url.pathname === '/api/generate') {
        const body = init?.body;
        if (typeof body !== 'string') throw new Error('expected string request body');
        posts.push(JSON.parse(body));
        return Promise.resolve(Response.json({
          batchId,
          status: 'running',
          pool: 'shared',
          tiles: [{ tileId: 't1', tileIndex: 0, seed: 1 }],
        }, { status: 201 }));
      }
      return Promise.resolve(events());
    }) as unknown as typeof fetch;
    return { posts };
  }

  async function runGenerate(client: QueryClient, onAccepted: (batchId: string) => void): Promise<unknown> {
    const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
    let rejection: unknown;
    await act(async () => {
      try {
        await result.current.generate(request, { onAccepted });
      } catch (error) {
        rejection = error;
      }
    });
    return rejection;
  }

  test('a 201 followed by an events 503 reports acceptance and normalizes to a truncated stream', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const invalidateQueries = mock(() => Promise.resolve());
    client.invalidateQueries = invalidateQueries;
    const batchId = '00000000-0000-4000-8000-000000000b01';
    const { posts } = acceptedThen(batchId, () => Response.json({ error: 'unavailable' }, { status: 503 }));
    const accepted: string[] = [];

    const rejection = await runGenerate(client, (id) => { accepted.push(id); });

    expect(accepted).toEqual([batchId]);
    expect(rejection).toMatchObject({ name: 'StreamTruncatedError', batchId });
    expect(useAtelierStore.getState().toasts).toHaveLength(0);
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: historyKeys.all() });
    expect(posts).toEqual([request]);
  });

  test('a 201 followed by a non-SSE events response keeps the accepted identity', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const batchId = '00000000-0000-4000-8000-000000000b02';
    acceptedThen(batchId, () => new Response('<html></html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    }));
    const accepted: string[] = [];

    const rejection = await runGenerate(client, (id) => { accepted.push(id); });

    expect(accepted).toEqual([batchId]);
    expect(rejection).toMatchObject({ name: 'StreamTruncatedError', batchId });
    expect(useAtelierStore.getState().toasts).toHaveLength(0);
  });

  test('the real batch event still writes the server createdAt into the cache after acceptance', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const batchId = '00000000-0000-4000-8000-000000000b03';
    acceptedThen(batchId, () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const encoder = new TextEncoder();
          controller.enqueue(encoder.encode(`event: batch\ndata: ${JSON.stringify({
            batchId,
            status: 'running',
            createdAt: 1_700_000_000_123,
            tiles: [{ tileId: 't1', tileIndex: 0, seed: 1 }],
          })}\n\n`));
          controller.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify({ batchId })}\n\n`));
          controller.close();
        },
      });
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    });
    const accepted: string[] = [];

    const rejection = await runGenerate(client, (id) => { accepted.push(id); });

    expect(rejection).toBeUndefined();
    expect(accepted).toEqual([batchId]);
    const data = client.getQueryData<{ pages: readonly { items: readonly Batch[] }[] }>(historyKeys.list());
    expect(data?.pages[0]?.items.find((batch) => batch.id === batchId)).toMatchObject({
      createdAt: 1_700_000_000_123,
      tiles: [{ id: 't1', status: 'loading' }],
    });
  });

  test('an unaccepted 429 never reports acceptance and keeps the ApiError', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    globalThis.fetch = mock(() => Promise.resolve(Response.json(
      { error: 'queue full', code: 'QUEUE_FULL', retry_after_seconds: 1 },
      { status: 429 },
    ))) as unknown as typeof fetch;
    const accepted: string[] = [];

    const rejection = await runGenerate(client, (id) => { accepted.push(id); });

    expect(accepted).toEqual([]);
    expect(rejection).toMatchObject({ name: 'ApiError', status: 429 });
  });

  test('offline, a submission fails at once instead of waiting for the network', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    globalThis.fetch = mock(() => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch;
    onlineManager.setOnline(false);
    try {
      const rejection = await runGenerate(client, () => undefined);
      expect(rejection).toBeInstanceOf(TypeError);
    } finally {
      onlineManager.setOnline(true);
    }
  });
});

describe('useGenerate optimistic batch', () => {
  const videoModel: Model = {
    id: 'minimax-h3-i2v',
    name: 'MiniMax H3',
    backend: 'local',
    tag: 'comfyui',
    latency: 'slow',
    supportedRatios: ['16:9'],
    supportedDurations: [124, 243, 362],
    defaultDuration: 124,
    supportsI2V: true,
    outputsVideo: true,
    pool: 'local',
    concurrencyCapPerUser: 1,
    maxCountPerBatch: 1,
  };

  async function optimisticBatch(request: GenerateRequest, batchId: string) {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    globalThis.fetch = mock((input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input), 'http://local');
      if (url.pathname === '/api/generate') {
        return Promise.resolve(Response.json({ batchId, status: 'queued', pool: 'local', tiles: [{ tileId: 't1', tileIndex: 0, seed: 1 }] }, { status: 201 }));
      }
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const encoder = new TextEncoder();
          controller.enqueue(encoder.encode(`event: batch\ndata: ${JSON.stringify({
            batchId, status: 'queued', createdAt: 1_700_000_000_000,
            tiles: [{ tileId: 't1', tileIndex: 0, seed: 1 }],
          })}\n\n`));
          controller.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify({ batchId })}\n\n`));
          controller.close();
        },
      });
      return Promise.resolve(new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    }) as unknown as typeof fetch;

    const { result } = renderHook(() => useGenerate(new Map([[videoModel.id, videoModel]])), { wrapper: wrapper(client) });
    await act(async () => {
      await result.current.generate(request);
    });
    const data = client.getQueryData<{ pages: readonly { items: readonly Batch[] }[] }>(historyKeys.list());
    return data?.pages[0]?.items.find((batch) => batch.id === batchId);
  }

  test('an immediate MOSS reroll or retry preserves the requested mode and edited boxes', async () => {
    const moss: GenerateRequest['moss'] = {
      mode: 'layout',
      plan: {
        version: 1, canvas: 'single', summary: 'A garden.', subjects: [],
        items: [{ label: 'object', caption: 'Edited bench.', bbox: [100, 200, 400, 600] }],
      },
    };
    const batch = await optimisticBatch({
      prompt: 'A garden.', modelId: 'moss-base', ratio: '1:1', count: 1, moss,
    }, '00000000-0000-4000-8000-000000000a03');
    const tile = batch?.tiles[0];
    if (!batch || !tile) throw new Error('missing optimistic MOSS batch');
    expect(buildHistoricalRequest(batch, { kind: 'reroll' }).moss).toEqual(moss);
    expect(buildHistoricalRequest(batch, { kind: 'retry', tile, seed: tile.seed }).moss).toEqual(moss);
  });

  test('preserves the requested duration and source for an immediate rerun', async () => {
    const batch = await optimisticBatch({
      prompt: 'animate',
      modelId: videoModel.id,
      ratio: '16:9',
      count: 1,
      i2vSourceUploadId: 'upload-src',
      durationFrames: 362,
    }, '00000000-0000-4000-8000-000000000a01');
    expect(batch).toMatchObject({ i2vSourceUploadId: 'upload-src', durationFrames: 362 });
  });

  test('falls back to the selected model default duration when the request omits it', async () => {
    const batch = await optimisticBatch({
      prompt: 'animate',
      modelId: videoModel.id,
      ratio: '16:9',
      count: 1,
      i2vSourceUploadId: 'upload-src',
    }, '00000000-0000-4000-8000-000000000a02');
    expect(batch?.durationFrames).toBe(124);
  });
});

describe('useGenerate terminal-event dedup', () => {
  test('a duplicate terminal event for the same tile is dropped with a warning', async () => {
    const originalWarn = console.warn;
    console.warn = mock(() => undefined);
    try {
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
      });
      client.setQueryData(modelKeys.list(), [sharedModel]);
      const batchId = '00000000-0000-4000-8000-000000000903';
      globalThis.fetch = mock((input: RequestInfo | URL) => {
        const url = new URL(input instanceof Request ? input.url : String(input), 'http://local');
        if (url.pathname === '/api/generate') {
          return Promise.resolve(Response.json({
            batchId,
            status: 'running',
            pool: 'shared',
            tiles: [
              { tileId: 't1', tileIndex: 0, seed: 1 },
              { tileId: 't2', tileIndex: 1, seed: 2 },
              { tileId: 't3', tileIndex: 2, seed: 3 },
            ],
          }, { status: 201 }));
        }
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const encoder = new TextEncoder();
            controller.enqueue(encoder.encode(`event: batch\ndata: ${JSON.stringify({
              batchId,
              status: 'running',
              createdAt: 1_700_000_000_000,
              tiles: [
                { tileId: 't1', tileIndex: 0, seed: 1 },
                { tileId: 't2', tileIndex: 1, seed: 2 },
                { tileId: 't3', tileIndex: 2, seed: 3 },
              ],
            })}\n\n`));
            controller.enqueue(encoder.encode(`event: tile\ndata: ${JSON.stringify({
              tileId: 't1', tileIndex: 0, status: 'done',
              url: '/api/img/t1', thumbUrl: '/api/img/t1/thumb',
              ext: 'png', mime: 'image/png', completedAt: 100,
            })}\n\n`));
            // Duplicate of t1's terminal — simulates the batches.events race
            // before the server-side fix landed, or any future regression.
            controller.enqueue(encoder.encode(`event: tile\ndata: ${JSON.stringify({
              tileId: 't1', tileIndex: 0, status: 'done',
              url: '/api/img/t1', thumbUrl: '/api/img/t1/thumb',
              ext: 'png', mime: 'image/png', completedAt: 100,
            })}\n\n`));
            controller.enqueue(encoder.encode(`event: tile\ndata: ${JSON.stringify({
              tileId: 't2', tileIndex: 1, status: 'done',
              url: '/api/img/t2', thumbUrl: '/api/img/t2/thumb',
              ext: 'png', mime: 'image/png', completedAt: 200,
            })}\n\n`));
            controller.enqueue(encoder.encode(`event: tile\ndata: ${JSON.stringify({
              tileId: 't3', tileIndex: 2, status: 'done',
              url: '/api/img/t3', thumbUrl: '/api/img/t3/thumb',
              ext: 'png', mime: 'image/png', completedAt: 300,
            })}\n\n`));
            controller.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify({ batchId })}\n\n`));
            controller.close();
          },
        });
        return Promise.resolve(new Response(stream, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        }));
      }) as unknown as typeof fetch;

      const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
      await act(async () => {
        await result.current.generate({
          prompt: 'make an image',
          modelId: 'mock-slow',
          ratio: '1:1',
          count: 3,
        });
      });

      const warnMock = console.warn as unknown as { mock: { calls: readonly (readonly unknown[])[] } };
      expect(warnMock.mock.calls.some((args) => {
        const first = args[0];
        return typeof first === 'string' && first.includes('duplicate terminal event for tile');
      })).toBe(true);
    } finally {
      console.warn = originalWarn;
    }
  });

  test('a canceled-then-done sequence on the same tile only counts the first terminal', async () => {
    const originalWarn = console.warn;
    console.warn = mock(() => undefined);
    try {
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
      });
      client.setQueryData(modelKeys.list(), [sharedModel]);
      const batchId = '00000000-0000-4000-8000-000000000904';
      globalThis.fetch = mock((input: RequestInfo | URL) => {
        const url = new URL(input instanceof Request ? input.url : String(input), 'http://local');
        if (url.pathname === '/api/generate') {
          return Promise.resolve(Response.json({
            batchId,
            status: 'running',
            pool: 'shared',
            tiles: [
              { tileId: 't1', tileIndex: 0, seed: 1 },
              { tileId: 't2', tileIndex: 1, seed: 2 },
            ],
          }, { status: 201 }));
        }
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const encoder = new TextEncoder();
            controller.enqueue(encoder.encode(`event: batch\ndata: ${JSON.stringify({
              batchId,
              status: 'running',
              createdAt: 1_700_000_000_000,
              tiles: [
                { tileId: 't1', tileIndex: 0, seed: 1 },
                { tileId: 't2', tileIndex: 1, seed: 2 },
              ],
            })}\n\n`));
            // canceled is a terminal — counts once.
            controller.enqueue(encoder.encode(`event: tile\ndata: ${JSON.stringify({
              tileId: 't1', tileIndex: 0, status: 'canceled', completedAt: 100,
            })}\n\n`));
            // Late duplicate done for the same tile id — must be dropped.
            controller.enqueue(encoder.encode(`event: tile\ndata: ${JSON.stringify({
              tileId: 't1', tileIndex: 0, status: 'done',
              url: '/api/img/t1', thumbUrl: '/api/img/t1/thumb',
              ext: 'png', mime: 'image/png', completedAt: 150,
            })}\n\n`));
            controller.enqueue(encoder.encode(`event: tile\ndata: ${JSON.stringify({
              tileId: 't2', tileIndex: 1, status: 'done',
              url: '/api/img/t2', thumbUrl: '/api/img/t2/thumb',
              ext: 'png', mime: 'image/png', completedAt: 200,
            })}\n\n`));
            controller.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify({ batchId })}\n\n`));
            controller.close();
          },
        });
        return Promise.resolve(new Response(stream, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        }));
      }) as unknown as typeof fetch;

      const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
      await act(async () => {
        await result.current.generate({
          prompt: 'make an image',
          modelId: 'mock-slow',
          ratio: '1:1',
          count: 2,
        });
      });

      const warnMock = console.warn as unknown as { mock: { calls: readonly (readonly unknown[])[] } };
      expect(warnMock.mock.calls.some((args) => {
        const first = args[0];
        return typeof first === 'string' && first.includes('duplicate terminal event for tile');
      })).toBe(true);
    } finally {
      console.warn = originalWarn;
    }
  });
});

describe('useGenerate idempotent replay', () => {
  const replayedId = '00000000-0000-4000-8000-000000000c01';
  type CachedHistory = HistoryData;

  function sse(frames: readonly { event: string; data: unknown }[]): string {
    return frames.map((frame) => `event: ${frame.event}\ndata: ${JSON.stringify(frame.data)}\n\n`).join('');
  }

  function replayThen(events: string): void {
    globalThis.fetch = mock((input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input), 'http://local');
      if (url.pathname === '/api/generate') {
        return Promise.resolve(Response.json({
          batchId: replayedId,
          status: 'running',
          pool: 'shared',
          tiles: [{ tileId: 'rt1', tileIndex: 0, seed: 1 }],
          replayed: true,
        }, { status: 200 }));
      }
      return Promise.resolve(new Response(events, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    }) as unknown as typeof fetch;
  }

  const replayEvents = sse([
    { event: 'batch', data: { batchId: replayedId, status: 'running', createdAt: 1_700_000_000_500, tiles: [{ tileId: 'rt1', tileIndex: 0, seed: 1 }] } },
    { event: 'tile', data: { tileId: 'rt1', tileIndex: 0, status: 'done', url: '/api/img/rt1', ext: 'png', mime: 'image/png', completedAt: 10 } },
    { event: 'done', data: { batchId: replayedId } },
  ]);

  // The request the client re-sent after the draft changed: none of its
  // metadata describes the batch the server already holds under this key.
  const changedRequest = {
    prompt: 'changed draft prompt',
    modelId: 'mock-slow',
    ratio: '1:1',
    count: 1,
    refImageIds: ['new-draft-ref'],
    idempotencyKey: 'roll-1',
  } satisfies GenerateRequest;

  function cachedBatches(client: QueryClient): readonly Batch[] {
    return client.getQueryData<CachedHistory>(historyKeys.list())?.pages.flatMap((page) => page.items) ?? [];
  }

  test('a replay with changed draft settings keeps the server metadata and still applies tile updates', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    client.setQueryData(modelKeys.list(), [sharedModel]);
    const serverBatch: Batch = {
      id: replayedId,
      prompt: 'server prompt',
      modelId: 'mock-slow',
      modelLabel: 'Mock Slow',
      ratio: '1:1',
      createdAt: 1_700_000_000_000,
      collectionId: 'collection-1',
      pinned: true,
      status: 'running',
      tiles: [{ id: 'rt1', seed: 1, status: 'loading' }],
    };
    client.setQueryData<CachedHistory>(historyKeys.list(), {
      pages: [{ items: [serverBatch], nextCursor: null, hasLoadingTiles: true, loadingTileCount: 1, activeByModel: {} }],
      pageParams: [null],
      loadingTileCount: 1,
      activeByModel: {},
    });
    const invalidated: unknown[] = [];
    const originalInvalidate = client.invalidateQueries.bind(client);
    client.invalidateQueries = ((filters?: Parameters<QueryClient['invalidateQueries']>[0]) => {
      invalidated.push(filters?.queryKey);
      return originalInvalidate(filters);
    });
    replayThen(replayEvents);
    const accepted: string[] = [];

    const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
    await act(async () => {
      await result.current.generate(changedRequest, { onAccepted: (id) => { accepted.push(id); } });
    });

    expect(accepted).toEqual([replayedId]);
    const cached = cachedBatches(client).filter((batch) => batch.id === replayedId);
    expect(cached).toHaveLength(1);
    expect(cached[0]).toMatchObject({
      prompt: 'server prompt',
      collectionId: 'collection-1',
      pinned: true,
      createdAt: 1_700_000_000_000,
      tiles: [{ id: 'rt1', status: 'done' }],
    });
    // The re-sent draft's references never describe the replayed batch; a
    // Retry or Re-roll built from this cache would otherwise send them.
    expect(cached[0]?.tiles[0]).not.toHaveProperty('refImageIds');
    expect(invalidated).toContainEqual(historyKeys.all());
  });

  test('a replay of an archived batch is not inserted into Unsorted', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    client.setQueryData(modelKeys.list(), [sharedModel]);
    replayThen(replayEvents);

    const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
    await act(async () => {
      await result.current.generate(changedRequest);
    });

    expect(cachedBatches(client).some((batch) => batch.id === replayedId)).toBe(false);
    expect(useAtelierStore.getState().followAnchorId).not.toBe(replayedId);
  });

  test('a finished stream leaves another owner\'s registered controller in place', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    client.setQueryData(modelKeys.list(), [sharedModel]);
    const batchId = '00000000-0000-4000-8000-000000000c02';
    const foreign = new AbortController();
    globalThis.fetch = mock((input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input), 'http://local');
      if (url.pathname === '/api/generate') {
        return Promise.resolve(Response.json({
          batchId,
          status: 'running',
          pool: 'shared',
          tiles: [{ tileId: 'ft1', tileIndex: 0, seed: 1 }],
        }, { status: 201 }));
      }
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(sse([{ event: 'batch', data: {
            batchId, status: 'running', createdAt: 1, tiles: [{ tileId: 'ft1', tileIndex: 0, seed: 1 }],
          } }])));
        },
        async pull(controller) {
          // Once this stream registered the batch, a second stream of the same
          // batch (a replay) registers its own controller.
          for (let i = 0; i < 100 && getBatch(batchId) === undefined; i += 1) {
            await new Promise((resolve) => setTimeout(resolve, 1));
          }
          expect(getBatch(batchId)).toBeDefined();
          registerBatch(batchId, foreign);
          controller.enqueue(encoder.encode(sse([{ event: 'done', data: { batchId } }])));
          controller.close();
        },
      });
      return Promise.resolve(new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    }) as unknown as typeof fetch;

    const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
    await act(async () => {
      await result.current.generate({ prompt: 'p', modelId: 'mock-slow', ratio: '1:1', count: 1 });
    });

    expect(getBatch(batchId)?.controller).toBe(foreign);
    expect(foreign.signal.aborted).toBe(false);
  });
});

describe('useGenerate history reads in flight', () => {
  test('a history read sent before the batch existed cannot erase the streamed row', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const batchId = '00000000-0000-4000-8000-000000000c01';
    const olderRow = {
      id: '00000000-0000-4000-8000-000000000c00', prompt: 'older', ratio: '1:1', modelId: 'mock-slow', modelLabel: 'Mock Slow',
      createdAt: 1_600_000_000_000, collectionId: null, pinned: false, status: 'done',
      tiles: [],
    };
    let historyReads = 0;
    let releaseStaleRead: (() => void) | undefined;
    let releaseStream: (() => void) | undefined;
    const encoder = new TextEncoder();
    globalThis.fetch = mock((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input), 'http://local');
      if (url.pathname === '/api/history') {
        historyReads += 1;
        const page = Response.json({ items: [olderRow], nextCursor: null });
        if (historyReads === 1) return Promise.resolve(page);
        // The focus refetch was read before the batch row was committed.
        return new Promise<Response>((resolve) => { releaseStaleRead = () => { resolve(page); }; });
      }
      if (url.pathname === '/api/generate') {
        return Promise.resolve(Response.json({
          batchId, status: 'running', pool: 'shared', tiles: [{ tileId: 't1', tileIndex: 0, seed: 1 }],
        }, { status: 201 }));
      }
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(`event: batch\ndata: ${JSON.stringify({
            batchId, status: 'running', createdAt: 1_700_000_000_000, tiles: [{ tileId: 't1', tileIndex: 0, seed: 1 }],
          })}\n\n`));
          releaseStream = () => {
            controller.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify({ batchId })}\n\n`));
            controller.close();
          };
          init?.signal?.addEventListener('abort', () => { controller.error(init.signal?.reason); }, { once: true });
        },
      });
      return Promise.resolve(new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    }) as unknown as typeof fetch;

    await client.infiniteQuery(historyOpts());
    const staleRefetch = client.refetchQueries({ queryKey: historyKeys.list(), exact: true });
    await waitFor(() => { expect(historyReads).toBe(2); });

    const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
    let generation: Promise<unknown> | undefined;
    act(() => {
      generation = result.current.generate({ prompt: 'make an image', modelId: 'mock-slow', ratio: '1:1', count: 1 });
    });
    const ids = () => client.getQueryData<HistoryData>(historyKeys.list())?.pages.flatMap((page) => page.items.map((item) => item.id));
    await waitFor(() => { expect(ids()).toContain(batchId); });

    await act(async () => {
      releaseStaleRead?.();
      await staleRefetch.catch(() => undefined);
      await flushQueryNotifications();
    });
    expect(ids()).toEqual([batchId, olderRow.id]);

    await act(async () => {
      releaseStream?.();
      await generation;
    });
  });

  test('a next-page load in flight cannot erase the streamed row, and the page is re-requested', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const batchId = '00000000-0000-4000-8000-000000000d01';
    const row = (id: string, createdAt: number) => ({
      id, prompt: id, ratio: '1:1', modelId: 'mock-slow', modelLabel: 'Mock Slow',
      createdAt, collectionId: null, pinned: false, status: 'done', tiles: [],
    });
    const newer = row('00000000-0000-4000-8000-000000000d00', 1_600_000_000_000);
    const older = row('00000000-0000-4000-8000-0000000000d0', 1_500_000_000_000);
    const cursors: (string | null)[] = [];
    let releaseFirstNextPage: (() => void) | undefined;
    let releaseStream: (() => void) | undefined;
    const encoder = new TextEncoder();
    globalThis.fetch = mock((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input), 'http://local');
      if (url.pathname === '/api/history') {
        const cursor = url.searchParams.get('cursor');
        cursors.push(cursor);
        if (cursor === null) return Promise.resolve(Response.json({ items: [newer], nextCursor: 'c1' }));
        const page = Response.json({ items: [older], nextCursor: null });
        // The first next-page read began before the batch row existed.
        if (cursors.filter((value) => value === 'c1').length === 1) {
          return new Promise<Response>((resolve) => { releaseFirstNextPage = () => { resolve(page); }; });
        }
        return Promise.resolve(page);
      }
      if (url.pathname === '/api/generate') {
        return Promise.resolve(Response.json({
          batchId, status: 'running', pool: 'shared', tiles: [{ tileId: 't1', tileIndex: 0, seed: 1 }],
        }, { status: 201 }));
      }
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(`event: batch\ndata: ${JSON.stringify({
            batchId, status: 'running', createdAt: 1_700_000_000_000, tiles: [{ tileId: 't1', tileIndex: 0, seed: 1 }],
          })}\n\n`));
          releaseStream = () => {
            controller.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify({ batchId })}\n\n`));
            controller.close();
          };
          init?.signal?.addEventListener('abort', () => { controller.error(init.signal?.reason); }, { once: true });
        },
      });
      return Promise.resolve(new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    }) as unknown as typeof fetch;

    const observer = new InfiniteQueryObserver(client, historyOpts());
    const unsubscribe = observer.subscribe(() => undefined);
    await waitFor(() => { expect(observer.getCurrentResult().hasNextPage).toBe(true); });
    const nextPage = observer.fetchNextPage();
    await waitFor(() => { expect(cursors).toEqual([null, 'c1']); });

    const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
    let generation: Promise<unknown> | undefined;
    act(() => {
      generation = result.current.generate({ prompt: 'make an image', modelId: 'mock-slow', ratio: '1:1', count: 1 });
    });
    const ids = () => client.getQueryData<HistoryData>(historyKeys.list())?.pages.flatMap((page) => page.items.map((item) => item.id));
    await waitFor(() => { expect(ids()).toEqual([batchId, newer.id]); });

    await act(async () => {
      releaseFirstNextPage?.();
      await nextPage;
      await flushQueryNotifications();
    });
    // The cancelled page left no error behind and is simply requested again.
    expect(ids()).toEqual([batchId, newer.id]);
    expect(observer.getCurrentResult()).toMatchObject({ hasNextPage: true, isFetchNextPageError: false, isFetchingNextPage: false });
    await act(async () => { await observer.fetchNextPage(); });
    expect(ids()).toEqual([batchId, newer.id, older.id]);

    await act(async () => {
      releaseStream?.();
      await generation;
    });
    unsubscribe();
  });
});

describe('useGenerate writes beyond the Unsorted scope', () => {
  const encoder = new TextEncoder();
  const batchId = '00000000-0000-4000-8000-000000000e01';
  const row = (overrides: Partial<Batch> = {}): Batch => ({
    id: batchId, prompt: 'make an image', ratio: '1:1', modelId: 'mock-slow', modelLabel: 'Mock Slow',
    createdAt: 1_700_000_000_000, collectionId: null, pinned: false, status: 'running',
    tiles: [{ id: 't1', seed: 1, status: 'loading' }],
    ...overrides,
  });
  const doneTile = { tileId: 't1', tileIndex: 0, status: 'done', url: '/api/img/t1', ext: 'png', mime: 'image/png', completedAt: 1_700_000_000_500 };
  function streamFetch(options: { refresh?: (body: unknown) => Response; historyReads?: () => void } = {}) {
    const refreshBodies: unknown[] = [];
    const historyUrls: string[] = [];
    let releaseStream: (() => void) | undefined;
    globalThis.fetch = mock((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input), 'http://local');
      if (url.pathname === '/api/history') {
        historyUrls.push(url.search);
        options.historyReads?.();
        return Promise.resolve(Response.json({ items: [], nextCursor: null }));
      }
      if (url.pathname === '/api/history/refresh') {
        const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
        refreshBodies.push(body);
        return Promise.resolve(options.refresh ? options.refresh(body) : Response.json({ items: [], missingBatchIds: [] }));
      }
      if (url.pathname === '/api/generate') {
        return Promise.resolve(Response.json({ batchId, status: 'running', pool: 'shared', tiles: [{ tileId: 't1', tileIndex: 0, seed: 1 }] }, { status: 201 }));
      }
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(`event: batch\ndata: ${JSON.stringify({ batchId, status: 'running', createdAt: 1_700_000_000_000, tiles: [{ tileId: 't1', tileIndex: 0, seed: 1 }] })}\n\n`));
          releaseStream = () => {
            controller.enqueue(encoder.encode(`event: tile\ndata: ${JSON.stringify(doneTile)}\n\n`));
            controller.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify({ batchId })}\n\n`));
            controller.close();
          };
          init?.signal?.addEventListener('abort', () => { controller.error(init.signal?.reason); }, { once: true });
        },
      });
      return Promise.resolve(new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    }) as unknown as typeof fetch;
    return { refreshBodies, historyUrls, release: () => releaseStream?.() };
  }

  test('a terminal tile reaches every cached scope that shows the batch, not only Unsorted', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const pinnedKey = historyKeys.scoped({ kind: 'pinned' }, '');
    client.setQueryData<HistoryData>(historyKeys.list(), { pages: [{ items: [], nextCursor: null }], pageParams: [null] });
    const { release } = streamFetch();
    const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
    let generation: Promise<unknown> | undefined;
    act(() => { generation = result.current.generate({ prompt: 'make an image', modelId: 'mock-slow', ratio: '1:1', count: 1 }); });
    const unsortedTiles = () => client.getQueryData<HistoryData>(historyKeys.list())?.pages[0]?.items[0]?.tiles;
    await waitFor(() => { expect(unsortedTiles()?.[0]?.status).toBe('loading'); });
    // The user pinned it meanwhile and is looking at Pinned: that cache holds the row too.
    client.setQueryData<HistoryData>(pinnedKey, { pages: [{ items: [row({ pinned: true })], nextCursor: null }], pageParams: [null] });

    await act(async () => { release(); await generation; await flushQueryNotifications(); });
    expect(unsortedTiles()?.[0]?.status).toBe('done');
    expect(client.getQueryData<HistoryData>(pinnedKey)?.pages[0]?.items[0]?.tiles[0]?.status).toBe('done');
    expect(client.getQueryData<HistoryData>(pinnedKey)?.pages[0]?.items[0]?.status).toBe('done');
  });

  test('a clean stream settles with one bounded refresh of its batch instead of refetching every page', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const serverRow = { ...row({ status: 'done', provenance: { templateId: null, templateName: 'Still life', rollSeed: 7, pins: {} } }), tiles: [{ id: 't1', seed: 1, status: 'done', url: '/api/img/t1', ext: 'png', mime: 'image/png', completedAt: 1_700_000_000_500 }] };
    const { refreshBodies, historyUrls, release } = streamFetch({ refresh: () => Response.json({ items: [serverRow], missingBatchIds: [] }) });
    await client.infiniteQuery(historyOpts());
    const observer = new InfiniteQueryObserver(client, historyOpts());
    const unsubscribe = observer.subscribe(() => undefined);
    const readsBefore = historyUrls.length;
    const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
    let generation: Promise<unknown> | undefined;
    act(() => { generation = result.current.generate({ prompt: 'make an image', modelId: 'mock-slow', ratio: '1:1', count: 1 }); });
    const batchInCache = () => client.getQueryData<HistoryData>(historyKeys.list())?.pages[0]?.items.find((item) => item.id === batchId);
    await waitFor(() => { expect(batchInCache()).toBeDefined(); });
    await act(async () => { release(); await generation; await flushQueryNotifications(); });
    await waitFor(() => { expect(batchInCache()?.provenance?.templateName).toBe('Still life'); });
    expect(refreshBodies).toEqual([{ batchIds: [batchId], storyIds: [] }]);
    expect(historyUrls.length).toBe(readsBefore);
    unsubscribe();
  });

  test('a stream finishing during a history write marks history stale and reads once the write has settled', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const { refreshBodies, historyUrls, release } = streamFetch();
    await client.infiniteQuery(historyOpts());
    const observer = new InfiniteQueryObserver(client, historyOpts());
    const unsubscribe = observer.subscribe(() => undefined);
    const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
    let generation: Promise<unknown> | undefined;
    act(() => { generation = result.current.generate({ prompt: 'make an image', modelId: 'mock-slow', ratio: '1:1', count: 1 }); });
    await waitFor(() => { expect(client.getQueryData<HistoryData>(historyKeys.list())?.pages[0]?.items.find((item) => item.id === batchId)).toBeDefined(); });
    const readsBefore = historyUrls.length;
    // An archive (or move, pin, cancel) is in flight when the stream ends.
    const write = Promise.withResolvers<null>();
    const settled = client.getMutationCache()
      .build(client, { mutationKey: HISTORY_WRITE_MUTATION_KEY, mutationFn: () => write.promise })
      .execute(undefined);
    await act(async () => { release(); await generation; await flushQueryNotifications(); });
    // Neither the targeted refresh nor a scope GET runs over the pending write.
    expect(refreshBodies).toEqual([]);
    expect(historyUrls.length).toBe(readsBefore);
    expect(client.getQueryState(historyKeys.list())?.isInvalidated).toBe(true);
    // The next generation's insert finds the stale mark; its re-issued read
    // waits behind the write too.
    let second: Promise<unknown> | undefined;
    act(() => { second = result.current.generate({ prompt: 'another image', modelId: 'mock-slow', ratio: '1:1', count: 1 }); });
    await waitFor(() => { expect(getBatch(batchId)).toBeDefined(); });
    await act(async () => { await flushQueryNotifications(); });
    expect(historyUrls.length).toBe(readsBefore);
    await act(async () => { write.resolve(null); await settled; await flushQueryNotifications(); });
    await waitFor(() => { expect(historyUrls.length).toBe(readsBefore + 1); });
    await act(async () => { release(); await second; await flushQueryNotifications(); });
    unsubscribe();
  });

  test('a batch insert during a settle or sibling refetch re-issues that read instead of dropping it', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    let holdRead: PromiseWithResolvers<Response> | undefined;
    const reads: string[] = [];
    const older = { id: '00000000-0000-4000-8000-000000000e00', prompt: 'older', ratio: '1:1', modelId: 'mock-slow', modelLabel: 'Mock Slow', createdAt: 1_600_000_000_000, collectionId: null, pinned: false, status: 'done', tiles: [] };
    globalThis.fetch = mock((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input), 'http://local');
      if (url.pathname === '/api/history') {
        reads.push(url.search);
        if (reads.length === 2) {
          holdRead = Promise.withResolvers<Response>();
          return holdRead.promise;
        }
        return Promise.resolve(Response.json({ items: reads.length >= 3 ? [row(), older] : [older], nextCursor: null }));
      }
      if (url.pathname === '/api/generate') {
        return Promise.resolve(Response.json({ batchId, status: 'running', pool: 'shared', tiles: [{ tileId: 't1', tileIndex: 0, seed: 1 }] }, { status: 201 }));
      }
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(`event: batch\ndata: ${JSON.stringify({ batchId, status: 'running', createdAt: 1_700_000_000_000, tiles: [{ tileId: 't1', tileIndex: 0, seed: 1 }] })}\n\n`));
          init?.signal?.addEventListener('abort', () => { controller.error(init.signal?.reason); }, { once: true });
        },
      });
      return Promise.resolve(new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    }) as unknown as typeof fetch;

    await client.infiniteQuery(historyOpts());
    const observer = new InfiniteQueryObserver(client, historyOpts());
    const unsubscribe = observer.subscribe(() => undefined);
    // A settled write elsewhere: invalidate + refetch, held in flight.
    const invalidation = client.invalidateQueries({ queryKey: historyKeys.list(), exact: true });
    await waitFor(() => { expect(holdRead).toBeDefined(); });

    const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
    act(() => { void result.current.generate({ prompt: 'make an image', modelId: 'mock-slow', ratio: '1:1', count: 1 }).catch(() => undefined); });
    const ids = () => client.getQueryData<HistoryData>(historyKeys.list())?.pages.flatMap((page) => page.items.map((item) => item.id));
    await waitFor(() => { expect(ids()).toContain(batchId); });
    await act(async () => { await invalidation.catch(() => undefined); await flushQueryNotifications(); });
    // The held read was cancelled by the insert; a fresh one was sent after it.
    await waitFor(() => { expect(reads.length).toBe(3); });
    await waitFor(() => { expect(client.getQueryState(historyKeys.list())?.fetchStatus).toBe('idle'); });
    expect(ids()).toEqual([batchId, older.id]);
    expect(client.getQueryState(historyKeys.list())?.isInvalidated).toBe(false);
    unsubscribe();
  });
});

describe('useGenerate convergence with other history writers', () => {
  const encoder = new TextEncoder();
  const batchId = '00000000-0000-4000-8000-000000000f01';
  const row = (overrides: Partial<Batch> = {}): Batch => ({
    id: batchId, prompt: 'make an image', ratio: '1:1', modelId: 'mock-slow', modelLabel: 'Mock Slow',
    createdAt: 1_700_000_000_000, collectionId: null, pinned: false, status: 'running',
    tiles: [{ id: 't1', seed: 1, status: 'loading' }, { id: 't2', seed: 2, status: 'loading' }],
    ...overrides,
  });
  const batchEvent = { batchId, status: 'running', createdAt: 1_700_000_000_000, tiles: [{ tileId: 't1', tileIndex: 0, seed: 1 }, { tileId: 't2', tileIndex: 1, seed: 2 }] };
  const frame = (event: string, data: unknown) => encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  function streamFetch() {
    const historyUrls: string[] = [];
    let push: ((event: string, data: unknown) => void) | undefined;
    let close: (() => void) | undefined;
    globalThis.fetch = mock((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input), 'http://local');
      if (url.pathname === '/api/history') {
        historyUrls.push(url.search);
        return Promise.resolve(Response.json({ items: [], nextCursor: null }));
      }
      if (url.pathname === '/api/history/refresh') return Promise.resolve(Response.json({ items: [], missingBatchIds: [] }));
      if (url.pathname === '/api/generate') {
        return Promise.resolve(Response.json({ batchId, status: 'running', pool: 'shared', tiles: batchEvent.tiles }, { status: 201 }));
      }
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(frame('batch', batchEvent));
          push = (event, data) => { controller.enqueue(frame(event, data)); };
          close = () => { controller.close(); };
          init?.signal?.addEventListener('abort', () => { controller.error(init.signal?.reason); }, { once: true });
        },
      });
      return Promise.resolve(new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    }) as unknown as typeof fetch;
    return { historyUrls, push: (event: string, data: unknown) => push?.(event, data), close: () => close?.() };
  }

  const sharingClient = () => {
    const structuralSharing = historyOpts().structuralSharing;
    if (typeof structuralSharing !== 'function') throw new Error('history structural sharing missing');
    return new QueryClient({ defaultOptions: { queries: { retry: false, structuralSharing }, mutations: { retry: false } } });
  };

  test('a truncated stream during a history write marks history stale and reads once the write has settled', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const { historyUrls, close } = streamFetch();
    await client.infiniteQuery(historyOpts());
    const observer = new InfiniteQueryObserver(client, historyOpts());
    const unsubscribe = observer.subscribe(() => undefined);
    const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
    let generation: Promise<unknown> | undefined;
    act(() => { generation = result.current.generate({ prompt: 'make an image', modelId: 'mock-slow', ratio: '1:1', count: 2 }).catch(() => undefined); });
    await waitFor(() => { expect(getBatch(batchId)).toBeDefined(); });
    const readsBefore = historyUrls.length;
    const write = Promise.withResolvers<null>();
    const settled = client.getMutationCache()
      .build(client, { mutationKey: HISTORY_WRITE_MUTATION_KEY, mutationFn: () => write.promise })
      .execute(undefined);
    await act(async () => { close(); await generation; await flushQueryNotifications(); });
    expect(historyUrls.length).toBe(readsBefore);
    expect(client.getQueryState(historyKeys.list())?.isInvalidated).toBe(true);
    await act(async () => { write.resolve(null); await settled; await flushQueryNotifications(); });
    await waitFor(() => { expect(historyUrls.length).toBe(readsBefore + 1); });
    unsubscribe();
  });

  test('an SSE canceled terminal keeps the tile out of a history read sent before it', async () => {
    const client = sharingClient();
    client.setQueryData<HistoryData>(historyKeys.list(), { pages: [{ items: [], nextCursor: null }], pageParams: [null] });
    const { push, close } = streamFetch();
    const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
    let generation: Promise<unknown> | undefined;
    act(() => { generation = result.current.generate({ prompt: 'make an image', modelId: 'mock-slow', ratio: '1:1', count: 2 }).catch(() => undefined); });
    const tiles = () => client.getQueryData<HistoryData>(historyKeys.list())?.pages[0]?.items.find((item) => item.id === batchId)?.tiles.map((tile) => tile.id);
    await waitFor(() => { expect(tiles()).toEqual(['t1', 't2']); });
    await act(async () => { push('tile', { tileId: 't2', tileIndex: 1, status: 'canceled', completedAt: 100 }); await flushQueryNotifications(); });
    await waitFor(() => { expect(tiles()).toEqual(['t1']); });
    // A read that left before the cancel committed lands now.
    client.setQueryData<HistoryData>(historyKeys.list(), { pages: [{ items: [row()], nextCursor: null }], pageParams: [null] });
    expect(tiles()).toEqual(['t1']);
    await act(async () => { close(); await generation; await flushQueryNotifications(); });
  });

  test('the initial batch event keeps a cached row\'s collection and pin and skips Unsorted for a collection row', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const collectionKey = historyKeys.scoped({ kind: 'collection', id: 'c1' }, '');
    client.setQueryData<HistoryData>(historyKeys.list(), { pages: [{ items: [], nextCursor: null }], pageParams: [null] });
    // A sibling read already brought the row in, moved into a collection and pinned.
    client.setQueryData<HistoryData>(collectionKey, { pages: [{ items: [row({ collectionId: 'c1', pinned: true })], nextCursor: null }], pageParams: [null] });
    const { close } = streamFetch();
    const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
    let generation: Promise<unknown> | undefined;
    act(() => { generation = result.current.generate({ prompt: 'make an image', modelId: 'mock-slow', ratio: '1:1', count: 2 }).catch(() => undefined); });
    await waitFor(() => { expect(getBatch(batchId)).toBeDefined(); });
    await act(async () => { await flushQueryNotifications(); });
    expect(client.getQueryData<HistoryData>(historyKeys.list())?.pages[0]?.items).toEqual([]);
    expect(client.getQueryData<HistoryData>(collectionKey)?.pages[0]?.items[0]).toMatchObject({ collectionId: 'c1', pinned: true });
    await act(async () => { close(); await generation; await flushQueryNotifications(); });
  });

  test('the initial batch event keeps the pin of a cached Unsorted row', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const pinnedKey = historyKeys.scoped({ kind: 'pinned' }, '');
    client.setQueryData<HistoryData>(historyKeys.list(), { pages: [{ items: [], nextCursor: null }], pageParams: [null] });
    client.setQueryData<HistoryData>(pinnedKey, { pages: [{ items: [row({ pinned: true })], nextCursor: null }], pageParams: [null] });
    const { close } = streamFetch();
    const { result } = renderHook(() => useGenerate(allModelsById), { wrapper: wrapper(client) });
    let generation: Promise<unknown> | undefined;
    act(() => { generation = result.current.generate({ prompt: 'make an image', modelId: 'mock-slow', ratio: '1:1', count: 2 }).catch(() => undefined); });
    await waitFor(() => { expect(client.getQueryData<HistoryData>(historyKeys.list())?.pages[0]?.items[0]?.id).toBe(batchId); });
    expect(client.getQueryData<HistoryData>(historyKeys.list())?.pages[0]?.items[0]?.pinned).toBe(true);
    await act(async () => { close(); await generation; await flushQueryNotifications(); });
  });
});

describe('useGenerate collection receipts', () => {
  const batchId = '00000000-0000-4000-8000-000000000742';
  const tileId = 'destination-1';
  const request = { prompt: 'A pier at night', modelId: sharedModel.id, ratio: '1:1', count: 1, collectionId: 'night' } as const;

  for (const receipt of ['night', 'elsewhere', null, undefined] as const) {
    test('the stream starts in the acknowledged scope for ' + String(receipt), async () => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const actual = receipt ?? null;
      const key = actual === null ? historyKeys.list() : historyKeys.scoped({ kind: 'collection', id: actual }, '');
      const changes: (string | null)[][] = [];
      const tiles = [{ tileId, tileIndex: 0, seed: 1 }];
      const createdAt = 1_700_000_000_000;
      let first: Batch | undefined;
      const unsubscribe = client.getQueryCache().subscribe(() => {
        first ??= client.getQueryData<HistoryData>(key)?.pages[0]?.items[0];
      });
      const frame = (type: string, value: unknown) => 'event: ' + type + '\ndata: ' + JSON.stringify(value) + '\n\n';
      globalThis.fetch = mock((input: RequestInfo | URL) => {
        const path = new URL(input instanceof Request ? input.url : String(input), 'http://local').pathname;
        if (path === '/api/generate') return Promise.resolve(Response.json({
          batchId, collectionId: receipt, tiles, pool: 'shared', status: 'running',
        }, { status: 201 }));
        if (path === '/api/batches/' + batchId + '/events') return Promise.resolve(new Response(
          frame('batch', { batchId, tiles, createdAt, status: 'running' }) +
          frame('tile', { tileId, tileIndex: 0, status: 'done', url: '/api/img/destination-1', ext: 'png', mime: 'image/png', completedAt: 10 }) +
          frame('done', { batchId }), { headers: { 'content-type': 'text/event-stream' } },
        ));
        return Promise.resolve(Response.json({ items: [] }));
      }) as unknown as typeof fetch;
      const { result } = renderHook(() => useGenerate(allModelsById, (asked, stored) => { changes.push([asked, stored]); }),
        { wrapper: wrapper(client) });
      await act(async () => { await result.current.generate(request); });
      unsubscribe();
      expect(first).toMatchObject({ id: batchId, collectionId: actual, tiles: [{ status: 'loading' }] });
      expect(client.getQueryData<HistoryData>(key)?.pages[0]?.items[0]?.tiles[0]?.status).toBe('done');
      if (actual !== null) expect(client.getQueryData<HistoryData>(historyKeys.list())?.pages.flatMap(page => page.items) ?? []).toEqual([]);
      expect(changes).toEqual(receipt === 'night' ? [] : [['night', actual]]);
    });
  }

  test('a replay reports its stored destination without synthesizing a row from the resubmission', async () => {
    const client = new QueryClient();
    const changes: (string | null)[][] = [];
    globalThis.fetch = mock((input: RequestInfo | URL) => {
      const path = new URL(input instanceof Request ? input.url : String(input), 'http://local').pathname;
      if (path === '/api/generate') return Promise.resolve(Response.json({
        batchId, collectionId: 'day', replayed: true, status: 'done', tiles: [], pool: 'shared',
      }));
      return Promise.resolve(new Response('event: done\ndata: ' + JSON.stringify({ batchId }) + '\n\n',
        { headers: { 'content-type': 'text/event-stream' } }));
    }) as unknown as typeof fetch;
    const { result } = renderHook(() => useGenerate(allModelsById, (asked, stored) => { changes.push([asked, stored]); }),
      { wrapper: wrapper(client) });
    await act(async () => { await result.current.generate(request); });
    expect(changes).toEqual([['night', 'day']]);
    expect(client.getQueriesData({ queryKey: historyKeys.all() })).toEqual([]);
  });
});
