import { describe, expect, test } from 'bun:test';
import fc from 'fast-check';
import sharp from 'sharp';
import { fitReferenceDimensions, fitReferencePixels } from './fitReferencePixels';

async function jpeg(width: number, height: number, orientation?: number): Promise<Uint8Array> {
  const pipeline = sharp({ create: { width, height, channels: 3, background: '#336699' } }).jpeg();
  if (orientation !== undefined) pipeline.withMetadata({ orientation });
  return (await pipeline.toUint8Array()).data;
}

async function size(bytes: Uint8Array): Promise<{ width?: number; height?: number; format?: string }> {
  const { width, height, format } = await sharp(bytes).metadata();
  return { width, height, format };
}

describe('fitReferenceDimensions', () => {
  test('leaves pictures inside both limits untouched', () => {
    const dims = [{ width: 100, height: 50 }, { width: 40, height: 40 }];
    expect(fitReferenceDimensions(dims, { each: 10_000, total: 20_000 })).toEqual(dims);
  });

  test('scales a picture over the per-picture limit to fit it, keeping the aspect and rounding down', () => {
    const [fitted] = fitReferenceDimensions([{ width: 300, height: 200 }], { each: 15_000, total: 1_000_000 });
    expect(fitted).toEqual({ width: 150, height: 100 });
    const [odd] = fitReferenceDimensions([{ width: 1001, height: 999 }], { each: 500_000, total: 1_000_000 });
    expect((odd?.width ?? 0) * (odd?.height ?? 0)).toBeLessThanOrEqual(500_000);
    expect(odd?.width).toBe(Math.floor(1001 * Math.sqrt(500_000 / (1001 * 999))));
  });

  test('scales every picture by one factor when together they exceed the total', () => {
    const fitted = fitReferenceDimensions(
      [{ width: 200, height: 100 }, { width: 100, height: 100 }, { width: 400, height: 400 }],
      { each: 40_000, total: 45_000 },
    );
    // The 160,000 px picture first fits the 40,000 px limit at 200x200.
    const total = fitted.reduce((sum, { width, height }) => sum + width * height, 0);
    expect(total).toBeLessThanOrEqual(45_000);
    expect(fitted).toEqual([{ width: 160, height: 80 }, { width: 80, height: 80 }, { width: 160, height: 160 }]);
  });
});

describe('fitReferencePixels', () => {
  test('preserves slot colours and shapes across parallel and serial batches', async () => {
    const slot = fc.record({ portrait: fc.boolean(), scale: fc.constantFrom(1, 2, 4) });
    await fc.assert(fc.asyncProperty(fc.array(slot, { minLength: 2, maxLength: 4 }), async (slots) => {
      // Each slot fits exactly at 8x4 or 4x8. The red channel identifies its position.
      const pictures = await Promise.all(slots.map(async ({ portrait, scale }, index) => {
        const width = (portrait ? 4 : 8) * scale;
        const height = (portrait ? 8 : 4) * scale;
        const background = { r: index * 64, g: 0, b: 0 };
        const { data } = await sharp({ create: { width, height, channels: 3, background } }).png().toUint8Array();
        return { bytes: data, mime: 'image/png' as const };
      }));
      const out = await fitReferencePixels(pictures, { each: 32, total: 128 });
      expect(out).toHaveLength(slots.length);
      for (const [index, picture] of out.entries()) {
        const slot = slots[index];
        const input = pictures[index];
        if (!slot || !input) throw new Error('unexpected output slot');
        if (slot.scale === 1) expect(picture).toBe(input);
        const { info, data } = await sharp(picture.bytes).raw().toBuffer({ resolveWithObject: true });
        expect([info.width, info.height]).toEqual(slot.portrait ? [4, 8] : [8, 4]);
        expect(data[0]).toBe(index * 64);
      }
    }), { numRuns: 30 });
  });

  test('passes pictures inside both limits through byte-identical', async () => {
    const pictures = [{ bytes: await jpeg(64, 32), mime: 'image/jpeg' as const }, { bytes: await jpeg(32, 32), mime: 'image/jpeg' as const }];
    const out = await fitReferencePixels(pictures, { each: 4096, total: 8192 });
    expect(out[0]).toBe(pictures[0]);
    expect(out[1]).toBe(pictures[1]);
  });

  test('re-encodes only the pictures it scales, as lossless PNG at the fitted size', async () => {
    const small = { bytes: await jpeg(32, 32), mime: 'image/jpeg' as const };
    const large = { bytes: await jpeg(400, 200), mime: 'image/jpeg' as const };
    const out = await fitReferencePixels([small, large], { each: 20_000, total: 100_000 });
    expect(out[0]).toBe(small);
    expect(out[1]?.mime).toBe('image/png');
    expect(await size(out[1]?.bytes ?? new Uint8Array())).toEqual({ width: 200, height: 100, format: 'png' });
  });

  test('scales all pictures when together they exceed the total', async () => {
    const out = await fitReferencePixels(
      [{ bytes: await jpeg(100, 100), mime: 'image/jpeg' }, { bytes: await jpeg(100, 100), mime: 'image/jpeg' }],
      { each: 10_000, total: 10_000 },
    );
    for (const picture of out) expect(await size(picture.bytes)).toEqual({ width: 70, height: 70, format: 'png' });
  });

  test('fits a rotated photo in its upright orientation', async () => {
    const out = await fitReferencePixels([{ bytes: await jpeg(200, 100, 6), mime: 'image/jpeg' }], { each: 5_000, total: 5_000 });
    expect(await size(out[0]?.bytes ?? new Uint8Array())).toEqual({ width: 50, height: 100, format: 'png' });
  });

  test('a scaled picture is written as 8-bit RGB without alpha, so it stays under the worker input limit', async () => {
    const rgba16 = (await sharp({ create: { width: 400, height: 200, channels: 4, background: { r: 51, g: 102, b: 153, alpha: 0.5 } } })
      .toColourspace('rgb16')
      .png()
      .toUint8Array()).data;
    const before = await sharp(rgba16).metadata();
    expect({ channels: before.channels, depth: before.depth }).toEqual({ channels: 4, depth: 'ushort' });
    const out = await fitReferencePixels([{ bytes: rgba16, mime: 'image/png' }], { each: 20_000, total: 100_000 });
    const after = await sharp(out[0]?.bytes ?? new Uint8Array()).metadata();
    expect({ width: after.width, height: after.height, channels: after.channels, depth: after.depth, hasAlpha: after.hasAlpha })
      .toEqual({ width: 200, height: 100, channels: 3, depth: 'uchar', hasAlpha: false });
    // Alpha is discarded, not blended against a backdrop: the colour stays the
    // picture's own (to a rounding step), as the worker's loader reads it.
    const { data } = await sharp(out[0]?.bytes ?? new Uint8Array()).raw().toBuffer({ resolveWithObject: true });
    for (const [channel, expected] of [51, 102, 153].entries()) {
      expect(Math.abs((data[channel] ?? 0) - expected)).toBeLessThanOrEqual(1);
    }
  });

  test('refuses work once the signal has aborted', async () => {
    const controller = new AbortController();
    controller.abort(new Error('stop'));
    let caught: unknown;
    try {
      await fitReferencePixels([{ bytes: await jpeg(400, 200), mime: 'image/jpeg' }], { each: 100, total: 100 }, controller.signal);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
  });

  test('honours cancellation during metadata even when every picture fits', async () => {
    const controller = new AbortController();
    const picture = { bytes: await jpeg(8, 8), mime: 'image/jpeg' as const };
    const pending = fitReferencePixels([picture, picture], { each: 64, total: 128 }, controller.signal);
    const reason = new Error('stop during metadata');
    controller.abort(reason);
    expect(await pending.catch((error: unknown) => error)).toBe(reason);
  });

  test('honours cancellation after parallel encodes have started', async () => {
    const controller = new AbortController();
    const reason = new Error('stop during encode');
    const bytes = await jpeg(32, 32);
    let reads = 0;
    const picture = {
      mime: 'image/jpeg' as const,
      get bytes() {
        // The second read supplies the encoder after metadata has settled.
        if (++reads === 2) queueMicrotask(() => { controller.abort(reason); });
        return bytes;
      },
    };
    const pending = fitReferencePixels([picture, { bytes, mime: 'image/jpeg' }], { each: 64, total: 128 }, controller.signal);
    expect(await pending.catch((error: unknown) => error)).toBe(reason);
  });

  test('rejects an undecodable picture', async () => {
    let caught: unknown;
    try {
      await fitReferencePixels([{ bytes: new Uint8Array([1, 2, 3]), mime: 'image/png' }], { each: 100, total: 100 });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
  });
});
