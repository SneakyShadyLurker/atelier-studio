import type { Batch, Collection, CollectionsResponse } from '@atelier/shared';

declare global {
  interface Window {
    __collectionRequests?: string[];
  }
}

/** Opt-in writable studio. Only the local tab's synthetic rows change. */
export function collectionFixture(library: CollectionsResponse, batches: readonly Batch[], extra: number, delay: number) {
  const log: string[] = [];
  window.__collectionRequests = log;
  let items = [...library.items];
  let feed = [...batches];
  let serial = 0;
  let archived = 0;
  const seed = batches[0];
  if (seed) {
    for (let i = 0; i < extra; i++) {
      const id = 'scope-' + String(i);
      items.push({ id, name: 'Study ' + String(i), count: 1, archivedCount: 0, createdAt: i });
      feed.push({ ...seed, id, collectionId: id, pinned: false, tiles: seed.tiles.map(tile => ({ ...tile, id: id + tile.id })) });
    }
  }

  function snapshot(): CollectionsResponse {
    return {
      items: items.map(item => ({ ...item, count: feed.filter(batch => batch.collectionId === item.id).length })),
      summary: {
        ...library.summary, totalCount: feed.length, archivedTotalCount: archived,
        unsortedCount: feed.filter(batch => !batch.collectionId).length,
        pinnedCount: feed.filter(batch => batch.pinned).length,
      },
    };
  }
  return (url: URL, method: string, init?: RequestInit): Promise<Response> | undefined => {
    const path = url.pathname;
    if (path !== '/api/history' && path !== '/api/collections' && !path.startsWith('/api/collections/')) return;
    log.push(method + ' ' + path + url.search);
    const ok = (payload: unknown) => Promise.resolve(Response.json(payload));
    const written = () => new Promise<Response>(resolve => {
      window.setTimeout(() => { resolve(new Response(null, { status: 204 })); }, delay);
    });
    if (path === '/api/history') {
      const collection = url.searchParams.get('collectionId');
      const pinned = url.searchParams.get('pinned') === 'true';
      const q = url.searchParams.get('q')?.toLowerCase();
      const matches = (batch: Batch) =>
        (collection === null || (collection === 'null' ? batch.collectionId === null : batch.collectionId === collection))
        && (!pinned || batch.pinned) && (!q || batch.prompt.toLowerCase().includes(q));
      if (method === 'GET') return ok({ items: feed.filter(matches).reverse(), nextCursor: null });
      if (method !== 'DELETE' || !collection || q) return Promise.resolve(Response.json({ error: 'Bad scope' }, { status: 400 }));
      const removed = feed.filter(matches).length;
      archived += removed;
      feed = feed.filter(batch => !matches(batch));
      items = items.map(item => item.id === collection ? { ...item, archivedCount: item.archivedCount + removed } : item);
      return written();
    }
    const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { name: string; orderedIds: string[] };
    if (method === 'GET') return ok(snapshot());
    if (method === 'POST') {
      const created: Collection = {
        id: 'new-' + String(++serial), name: body.name, count: 0, archivedCount: 0, createdAt: Date.now(),
      };
      items.push(created);
      return ok(created);
    }
    if (method === 'PUT' && path.endsWith('/order')) {
      items = items.toSorted((a, b) => body.orderedIds.indexOf(a.id) - body.orderedIds.indexOf(b.id));
      return ok(snapshot());
    }
    const id = path.split('/').at(-1);
    if (method === 'PATCH') {
      items = items.map(item => item.id === id ? { ...item, name: body.name } : item);
      return ok(items.find(item => item.id === id));
    }
    if (method === 'DELETE') {
      items = items.filter(item => item.id !== id);
      feed = feed.map(batch => batch.collectionId === id ? { ...batch, collectionId: null } : batch);
      return written();
    }
    return Promise.resolve(Response.json({ error: 'Unsupported write' }, { status: 405 }));
  };
}
