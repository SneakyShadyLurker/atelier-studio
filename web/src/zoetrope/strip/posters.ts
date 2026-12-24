import { WINDOW_BUFFER, WINDOW_SIZE, windowStart } from './plan';

// The next shift of the mounted window can admit a short group at
// either edge. Only stage those neighbours, never the whole history.
export function enteringWindow<T>(items: readonly T[], start: number) {
  if (start < 0 || items.length <= WINDOW_SIZE) return [];
  const end = start + WINDOW_SIZE;
  const left = windowStart(start + WINDOW_BUFFER - 1, items.length);
  const right = windowStart(end - WINDOW_BUFFER, items.length) + WINDOW_SIZE;
  return [...items.slice(left, start), ...items.slice(end, right)];
}

// Even a local object URL needs an event loop turn to load. Do this
// before mounting the pictures. Leave decoding to their actual slits.
export function preparePosters(sources: readonly string[]) {
  const posters = sources.map(src => {
    const image = new Image();
    image.src = src;
    return image;
  });
  return () => { for (const image of posters) image.removeAttribute('src'); };
}
