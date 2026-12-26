import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import type { Batch, Tile } from '@atelier/shared';
import { downloadFilename, downloadTile, fetchImageBlob } from '../src/api/images';

afterEach(() => {
  mock.restore();
});

const tile: Extract<Tile, { status: 'done' }> = {
  id: 'tile-1',
  seed: 1,
  status: 'done',
  url: '/api/img/tile-1',
  ext: 'webp',
  mime: 'image/webp',
  completedAt: 1,
};

function batch(prompt: string): Batch {
  return {
    id: 'batch-1',
    prompt,
    ratio: '1:1',
    modelId: 'model-1',
    modelLabel: 'Model',
    createdAt: 1,
    collectionId: null,
      pinned: false,
      status: 'done',
    tiles: [{ ...tile, id: 'other' }, tile],
  };
}

describe('image download helpers', () => {
  test('uses the first six ASCII words and tile index for filenames', () => {
    expect(downloadFilename(batch('Ångström ceramic espresso cup on brushed steel workstation'), tile)).toBe('angstrom-ceramic-espresso-cup-on-brushed-02.webp');
  });

  test('falls back to atelier-image when the prompt has no ASCII words', () => {
    expect(downloadFilename(batch('絵文字だけ'), tile)).toBe('atelier-image-02.webp');
  });

  test('returns a blob with the tile mime type', async () => {
    globalThis.fetch = mock(() => new Response(new Blob(['bytes'], { type: 'application/octet-stream' }), { status: 200 })) as unknown as typeof fetch;

    const blob = await fetchImageBlob(tile);

    expect(blob.type).toBe('image/webp');
  });
});

describe('saving a file', () => {
  const originalFetch = globalThis.fetch;
  const share = mock((_data: ShareData) => Promise.resolve());

  function asIphone(): void {
    spyOn(CSS, 'supports').mockImplementation((name: string) => name === '-webkit-touch-callout');
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
  }

  beforeEach(() => {
    globalThis.fetch = mock(() => Promise.resolve(new Response(new Blob(['bytes'])))) as unknown as typeof fetch;
    share.mockReset();
    share.mockImplementation(() => Promise.resolve());
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    Reflect.deleteProperty(navigator, 'canShare');
    Reflect.deleteProperty(navigator, 'share');
  });

  test('downloads and names the file where there is no iOS share sheet', async () => {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    const click = spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    expect(await downloadTile(batch('A quiet harbour'), tile)).toEqual({ kind: 'saved', filename: 'a-quiet-harbour-02.webp' });
    expect(click).toHaveBeenCalledTimes(1);
    expect(share).not.toHaveBeenCalled();
  });

  test('hands an iPhone the picture through the share sheet, named and typed', async () => {
    asIphone();
    expect(await downloadTile(batch('A quiet harbour'), tile)).toEqual({ kind: 'shared' });
    const file = share.mock.calls[0]?.[0].files?.[0];
    expect(file?.name).toBe('a-quiet-harbour-02.webp');
    expect(file?.type).toBe('image/webp');
  });

  test('a closed share sheet is not a failure', async () => {
    asIphone();
    share.mockImplementation(() => Promise.reject(new DOMException('closed', 'AbortError')));
    expect(await downloadTile(batch('A quiet harbour'), tile)).toEqual({ kind: 'dismissed' });
  });

  test('a file that outlasted its tap waits for another, without a second request', async () => {
    asIphone();
    share.mockImplementationOnce(() => Promise.reject(new DOMException('expired', 'NotAllowedError')));
    const outcome = await downloadTile(batch('A quiet harbour'), tile);
    if (outcome.kind !== 'waiting') throw new Error(`expected a waiting file, got ${outcome.kind}`);
    expect(await outcome.share()).toEqual({ kind: 'shared' });
    expect(share).toHaveBeenCalledTimes(2);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  test('any other share failure is reported', () => {
    asIphone();
    share.mockImplementation(() => Promise.reject(new DOMException('broken', 'DataError')));
    return expect(downloadTile(batch('A quiet harbour'), tile)).rejects.toThrow('broken');
  });
});
