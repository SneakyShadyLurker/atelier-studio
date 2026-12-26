import type { Batch, DoneTile } from '@atelier/shared';
import { isIosWebKit } from '../lib/iosWebKit';
import { request } from './client';

function slugPrompt(prompt: string): string {
  const words = prompt
    .normalize('NFKD')
    .split('')
    .filter((char) => char.charCodeAt(0) <= 127)
    .join('')
    .toLowerCase()
    .match(/[a-z0-9]+/g)
    ?.slice(0, 6);
  return words && words.length > 0 ? words.join('-') : 'atelier-image';
}

export function downloadFilename(batch: Batch, tile: DoneTile): string {
  const index = batch.tiles.findIndex((item) => item.id === tile.id);
  return `${slugPrompt(batch.prompt)}-${String(index + 1).padStart(2, '0')}.${tile.ext}`;
}

export function sequenceDownloadFilename(batch: Batch): string {
  return `${slugPrompt(batch.prompt)}-sequence.mp4`;
}

export async function fetchImageBlob(tile: DoneTile): Promise<Blob> {
  const response = await request(`/img/${tile.id}`, { headers: { Accept: tile.mime } });
  const blob = await response.blob();
  return new Blob([blob], { type: tile.mime });
}

/** How a file left the app; `share` is a file still waiting for a fresh tap. */
export type SaveOutcome =
  | { readonly kind: 'saved'; readonly filename: string }
  | { readonly kind: 'shared' }
  | { readonly kind: 'dismissed' }
  | { readonly kind: 'waiting'; readonly filename: string; readonly share: () => Promise<SaveOutcome> };

/** iPhone and iPad: a download lands in the Files app, and only the system
    share sheet offers Photos (Save Image), AirDrop and the rest. */
function opensShareSheet(file: File): boolean {
  return isIosWebKit()
    && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
}

async function shareFile(file: File, retry: boolean): Promise<SaveOutcome> {
  try {
    await navigator.share({ files: [file] });
    return { kind: 'shared' };
  } catch (error) {
    const name = error instanceof DOMException ? error.name : '';
    if (name === 'AbortError') return { kind: 'dismissed' };
    // The tap that asked for it has expired: the file took longer to arrive
    // than WebKit lets an activation last. It is here now, so one more tap does.
    if (name === 'NotAllowedError' && retry) return { kind: 'waiting', filename: file.name, share: () => shareFile(file, false) };
    throw error;
  }
}

export async function downloadArtifact(path: string, mime: string, filename: string): Promise<SaveOutcome> {
  const response = await request(path, { headers: { Accept: mime } });
  const source = await response.blob();
  const file = new File([source], filename, { type: mime });
  if (opensShareSheet(file)) return shareFile(file, true);
  const blob = new Blob([source], { type: mime });
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // The click schedules the download; keep the object URL alive long enough
  // for Safari and Firefox to consume it.
  setTimeout(() => { URL.revokeObjectURL(href); }, 60_000);
  return { kind: 'saved', filename };
}

export async function downloadTile(batch: Batch, tile: DoneTile): Promise<SaveOutcome> {
  const filename = downloadFilename(batch, tile);
  return downloadArtifact(`/img/${tile.id}`, tile.mime, filename);
}
