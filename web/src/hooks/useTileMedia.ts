import { isVideoMime, type DoneTile } from '@atelier/shared';
import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { getMediaSnapshot, isMediaCacheable } from '../lib/mediaCache';
import { useCachedMedia } from './useCachedMedia';

// A strip pauses new network requests while it moves. Only a picture
// waiting for a URL needs to subscribe. A loaded poster should not render
// again at both ends of every drag. The feed never supplies a pause signal.
interface Pause {
  subscribe: (listener: () => void) => () => void;
  paused: () => boolean;
}

const noSubscription = () => () => undefined;
const running = () => false;

// Once requested, keep the same resource throughout a gesture. Newly
// mounted slits may paint local bytes, but a cold URL (including a fallback
// that became necessary during the drag) waits until the strip settles.
export function useDownload(url: string | undefined, moving: boolean | Pause) {
  const [started, setStarted] = useState(!moving || !url || !isMediaCacheable(url) ? url : undefined);
  const pending = url !== started && url && isMediaCacheable(url);
  const signal = pending && typeof moving !== 'boolean' ? moving : undefined;
  const paused = useSyncExternalStore(signal?.subscribe ?? noSubscription, signal?.paused ?? running, running);
  if (started === url) return url;
  if (pending && (moving === true || paused) && getMediaSnapshot(url)?.status !== 'ready') return undefined;
  setStarted(url);
  return url;
}

export function useTileMedia(tile: DoneTile, isAboveFold: boolean, moving: boolean | Pause = false) {
  const isVideo = isVideoMime(tile.mime);
  // Thumbnail first, then the full image, then a designed failure state the
  // user can retry (a clip fails from its own media error).
  const [media, setMedia] = useState<'thumb' | 'full' | 'failed'>(tile.thumbUrl ? 'thumb' : 'full');
  const [mediaAttempt, setMediaAttempt] = useState(0);
  // The thumbnail (a clip's poster) comes from the session media cache: a
  // virtualized remount repaints it from memory without a request. The
  // original stays a native <img src>; it is never cached here.
  const thumbUrl = (isVideo ? media !== 'failed' : media === 'thumb') ? tile.thumbUrl : undefined;
  const requested = useDownload(thumbUrl, moving);
  const thumb = useCachedMedia(
    requested,
    { priority: isAboveFold ? 'high' : undefined },
  );
  // The cache has already retried a transient failure: go to the original.
  if (!isVideo && media === 'thumb' && requested && thumb.status === 'error') setMedia('full');
  const imageRef = useRef<HTMLImageElement | null>(null);
  const [readyImage, setReadyImage] = useState<{ source: string; attempt: number; cached: boolean } | null>(null);
  const original = useDownload(!isVideo && media === 'full' ? tile.url : undefined, moving);
  const source = media === 'thumb' ? thumb.src : original;
  const ready = source !== undefined && readyImage?.source === source && readyImage.attempt === mediaAttempt;
  // Bytes already in memory on this mount: a repaint, not an arrival.
  const repaint = media === 'thumb' && thumb.cached;
  const reveal = async (image: HTMLImageElement, { cached, decoded }: { cached: boolean; decoded: boolean }) => {
    // Decode a newly arrived resource before handing the mat to the pixels.
    if (!decoded) await image.decode().catch(() => undefined);
    if (source === undefined || imageRef.current !== image || image.getAttribute('src') !== source || image.naturalWidth === 0) return;
    setReadyImage((current) => current?.source === source && current.attempt === mediaAttempt
      ? current
      : { source, attempt: mediaAttempt, cached });
  };
  const mediaFailed = media === 'failed';
  const retryMedia = useCallback(() => {
    setMedia(tile.thumbUrl ? 'thumb' : 'full');
    setMediaAttempt((attempt) => attempt + 1);
  }, [tile.thumbUrl]);
  const attachImage = (image: HTMLImageElement | null) => {
    imageRef.current = image;
    if (!image) return;
    // Observe both outcomes on the node. A cold lazy image can
    // finish before React delivers the event or attaches the ref.
    const loaded = () => { void reveal(image, { cached: repaint, decoded: false }); };
    const failed = () => {
      if (imageRef.current !== image) return;
      // The completion check and a queued error can describe the same request.
      setMedia((current) => current === media ? (current === 'thumb' ? 'full' : 'failed') : current);
    };
    image.addEventListener('load', loaded);
    image.addEventListener('error', failed);
    if (image.complete) {
      if (image.naturalWidth > 0) void reveal(image, { cached: true, decoded: true });
      else if (image.currentSrc) void image.decode().catch(failed);
    }
    return () => {
      image.removeEventListener('load', loaded);
      image.removeEventListener('error', failed);
      if (imageRef.current === image) imageRef.current = null;
    };
  };
  return {
    isVideo, mediaFailed, mediaAttempt, source, ready, attachImage, retryMedia,
    cached: repaint || (ready && readyImage.cached),
    poster: thumb.status === 'ready' ? thumb.src : undefined,
    videoFailed: () => { setMedia('failed'); },
  };
}
