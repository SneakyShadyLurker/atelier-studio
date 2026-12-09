import type { GptModerationNotice, MediaExt, MediaMime, TileErrorCategory, TileEvent } from '@atelier/shared';

interface TileDescriptor {
  readonly id: string;
  readonly tile_index: number;
}

/** Artifact and thumbnail URLs served by `GET /api/img/:tileId(/thumb)`. */
export function tileArtifactUrls(tileId: string): { url: string; thumbUrl: string } {
  return { url: `/api/img/${tileId}`, thumbUrl: `/api/img/${tileId}/thumb` };
}

/** The `done` tile SSE event for a committed artifact. */
export function doneTileEvent(
  tile: TileDescriptor,
  ext: MediaExt,
  mime: MediaMime,
  completedAt: number,
): Extract<TileEvent, { status: 'done' }> {
  return {
    tileId: tile.id,
    tileIndex: tile.tile_index,
    status: 'done',
    ...tileArtifactUrls(tile.id),
    ext,
    mime,
    completedAt,
  };
}

/** The transient `partial` preview SSE event for a running tile. */
export function partialTileEvent(
  tile: TileDescriptor,
  preview: string,
  index: number,
): Extract<TileEvent, { status: 'partial' }> {
  return {
    tileId: tile.id,
    tileIndex: tile.tile_index,
    status: 'partial',
    preview,
    index,
  };
}

/** The terminal `failed` tile SSE event. */
export function failedTileEvent(
  tile: TileDescriptor,
  error: TileErrorCategory,
  completedAt: number,
  moderation?: GptModerationNotice,
): Extract<TileEvent, { status: 'failed' }> {
  return {
    tileId: tile.id,
    tileIndex: tile.tile_index,
    status: 'failed',
    error,
    ...(moderation ? { moderation } : {}),
    completedAt,
  };
}

/** The terminal `canceled` tile SSE event. */
export function canceledTileEvent(
  tile: TileDescriptor,
  completedAt: number,
): Extract<TileEvent, { status: 'canceled' }> {
  return {
    tileId: tile.id,
    tileIndex: tile.tile_index,
    status: 'canceled',
    completedAt,
  };
}
