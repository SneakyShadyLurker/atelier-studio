import sharp, { type Metadata } from 'sharp';
import type { TileMime } from '@atelier/shared';
import { abortReason } from '../lifecycle/abort';
import { MAX_IMAGE_PIXELS } from './imageSniff';

export interface ReferencePixelLimits {
  /** Most pixels one picture may carry. */
  readonly each: number;
  /** Most pixels all pictures of one render may carry together. */
  readonly total: number;
}

export interface ReferencePicture {
  readonly bytes: Uint8Array;
  readonly mime: TileMime;
}

interface Dims {
  readonly width: number;
  readonly height: number;
}

function scaled({ width, height }: Dims, factor: number): Dims {
  return { width: Math.max(1, Math.floor(width * factor)), height: Math.max(1, Math.floor(height * factor)) };
}

/**
 * The size each picture is fitted to: one over `each` pixels is scaled down to
 * fit it, then, when the pictures together still exceed `total`, every one is
 * scaled by the same factor so the sum fits. Aspect is kept and sides round
 * down; a picture already inside both limits keeps its size.
 */
export function fitReferenceDimensions(dims: readonly Dims[], limits: ReferencePixelLimits): Dims[] {
  const each = dims.map((dim) => {
    const pixels = dim.width * dim.height;
    return pixels > limits.each ? scaled(dim, Math.sqrt(limits.each / pixels)) : dim;
  });
  const total = each.reduce((sum, { width, height }) => sum + width * height, 0);
  if (total <= limits.total) return each;
  const factor = Math.sqrt(limits.total / total);
  return each.map((dim) => scaled(dim, factor));
}

// EXIF orientations 5 to 8 turn the picture a quarter, so the stored width is
// the upright height.
function uprightDims(metadata: Metadata): Dims {
  const { width, height, orientation } = metadata;
  return orientation !== undefined && orientation >= 5 ? { width: height, height: width } : { width, height };
}

/**
 * Fits reference pictures to a model's pixel budget (`fitReferenceDimensions`)
 * before they reach the worker. Pictures already inside both limits are
 * returned as given, byte-identical, so an edit of a tile stays pixel-exact;
 * the rest are turned upright, resized with a Lanczos kernel and re-encoded as
 * lossless 8-bit RGB PNG. Alpha is discarded, as the worker's loader discards
 * it, which bounds a fitted picture at three bytes a pixel.
 *
 * libvips cannot interrupt encodes in flight. Drain every started encode
 * before releasing the render slot, even on failure or cancellation.
 */
export async function fitReferencePixels(
  pictures: readonly ReferencePicture[],
  limits: ReferencePixelLimits,
  signal?: AbortSignal,
): Promise<ReferencePicture[]> {
  function checkAbort(): void {
    if (signal?.aborted) throw abortReason(signal);
  }
  checkAbort();
  const dims = await Promise.all(pictures.map(async ({ bytes }) =>
    uprightDims(await sharp(bytes, { limitInputPixels: MAX_IMAGE_PIXELS }).metadata())));
  checkAbort();
  const fitted = fitReferenceDimensions(dims, limits);

  async function fit(picture: ReferencePicture, index: number): Promise<ReferencePicture> {
    checkAbort();
    const from = dims[index];
    const to = fitted[index];
    if (from === undefined || to === undefined || (to.width === from.width && to.height === from.height)) {
      return picture;
    }
    const { data } = await sharp(picture.bytes, { limitInputPixels: MAX_IMAGE_PIXELS })
      .rotate()
      .resize(to.width, to.height, { fit: 'fill', kernel: 'lanczos3' })
      .removeAlpha()
      .toColourspace('srgb')
      .png()
      .toUint8Array();
    return { bytes: data, mime: 'image/png' };
  }

  // Overlap at most one worker's three input slots and two full-size decodes.
  const pixels = dims.reduce((sum, { width, height }) => sum + width * height, 0);
  if (pictures.length > 1 && pictures.length <= 3 && pixels <= 2 * MAX_IMAGE_PIXELS) {
    const results = await Promise.allSettled(pictures.map(fit));
    checkAbort();
    return results.map((result) => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
  }
  const out: ReferencePicture[] = [];
  for (const [index, picture] of pictures.entries()) out.push(await fit(picture, index));
  checkAbort();
  return out;
}
