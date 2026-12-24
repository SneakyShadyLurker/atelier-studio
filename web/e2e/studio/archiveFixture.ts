import type { ArchivedTile, Batch, CollectionsResponse } from '@atelier/shared';

// Keep tile ids and archive order faithful to the cursor API. Deleting a
// picture permanently excludes it both from Restore and from live history.
export function archiveFixture(feed: readonly Batch[], scopes: CollectionsResponse, archived: Set<string>, failWrite: boolean, splitDates = false) {
  const hour = 3_600_000;
  const now = Date.now();
  const dates = new Map<string, number>();
  const deleted = new Set<string>();
  for (const [index, batch] of feed.entries()) {
    const age = Math.min(719.5, (feed.length - index - 1) * 240);
    for (const tile of batch.tiles) {
      if (tile.status !== 'done') continue;
      archived.add(tile.id);
      dates.set(tile.id, now - age * hour);
    }
  }
  if (splitDates) dates.set('studio-tile-4-2', now - hour);
  const visible = (id: string) => archived.has(id) && !deleted.has(id);
  const count = (rows: readonly Batch[]) => rows.reduce((acc, row) => acc + row.tiles.filter(t => visible(t.id)).length, 0);
  return (url: URL, method: string) => {
    if (url.pathname === '/api/collections' && method === 'GET') return Response.json({
      items: scopes.items.map(item => ({
        ...item, archivedCount: count(feed.filter(batch => batch.collectionId === item.id)),
      })),
      summary: {
        ...scopes.summary, archivedTotalCount: count(feed),
        archivedPinnedCount: count(feed.filter(batch => batch.pinned)),
        archivedUnsortedCount: count(feed.filter(batch => batch.collectionId === null)),
      },
    });
    if (url.pathname === '/api/archive' && method === 'GET') {
      const cursor = Number(url.searchParams.get('cursor') ?? 0);
      const size = Number(url.searchParams.get('limit') ?? 60);
      const scope = url.searchParams.get('collectionId');
      const pinned = url.searchParams.get('pinned') === 'true';
      const rows: ArchivedTile[] = [];
      for (const batch of [...feed].reverse()) {
        if (scope && (batch.collectionId ?? 'null') !== scope || pinned && !batch.pinned) continue;
        for (const tile of batch.tiles) {
          if (!visible(tile.id) || tile.status !== 'done') continue;
          rows.push({
            ...tile, batchId: batch.id, prompt: batch.prompt, ratio: batch.ratio, modelLabel: batch.modelLabel,
            archivedAt: dates.get(tile.id) ?? Date.now(),
          });
        }
      }
      return Response.json({
        items: rows.slice(cursor, cursor + size), nextCursor: cursor + size < rows.length ? String(cursor + size) : null,
        total: cursor ? null : rows.length,
      });
    }
    const id = /^\/api\/archive\/([^/]+)(?:\/restore)?$/.exec(url.pathname)?.[1];
    if (id || url.pathname === '/api/archive') {
      if (failWrite) return Response.json({ error: 'Could not change archive' }, { status: 409 });
      if (id && !visible(id)) return Response.json({ error: 'Missing picture' }, { status: 404 });
      if (method === 'DELETE') {
        if (id) deleted.add(id);
        else for (const tileId of archived) deleted.add(tileId);
        return new Response(null, { status: 204 });
      }
      if (method === 'POST' && id && url.pathname.endsWith('/restore')) {
        archived.delete(id);
        return new Response(null, { status: 204 });
      }
    }
    return null;
  };
}
