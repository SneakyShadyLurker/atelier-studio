import type { Virtualizer } from '@tanstack/react-virtual';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { isTouchViewport } from '../../hooks/useIsPhone';
import { readerTileReturn, type ReaderTile } from './readerTile';

type Feed = Virtualizer<HTMLDivElement, Element>;

/** Frames without a correction before a turned feed counts as settled, and when to stop trying. */
const STILL_FRAMES = 4;
const MAX_FRAMES = 60;

interface Turn {
  readonly atEnd: boolean;
  readonly tile: ReaderTile | null;
  /** The rows have been laid out at the new width. */
  laidOut: boolean;
  frames: number;
  still: number;
}

export interface FeedTurn {
  /** True while the phone turns: whatever moves the feed then is not the reader. Every observer and scroll asks first. */
  readonly active: () => boolean;
  /** The virtualizer has laid its rows out at a new width. */
  readonly laidOut: () => void;
  /** The place to hold: the newest end. */
  readonly atEnd: () => boolean;
  /** The reader took over, or asked for another place. */
  readonly cancel: () => void;
}

/**
 * Keeps the reader's place while the phone is turned. iPhone moves the scroller
 * itself around a rotation, before and after the rows are laid out at the new
 * width, and holds back what is written to it meanwhile. So the place is taken
 * as it was before the first sign of the turn, everything until the feed is
 * settled is ignored, and the place is given back then.
 *
 * The turn is read from the page's width, never the feed's: a sidebar that
 * closes beside the feed is no turn.
 */
export function useFeedTurn({ feedRef, atEndRef, readerTileRef, onSettled }: {
  readonly feedRef: RefObject<Feed | null>;
  readonly atEndRef: RefObject<boolean>;
  readonly readerTileRef: RefObject<ReaderTile | null>;
  readonly onSettled: () => void;
}): FeedTurn {
  const settledRef = useRef(onSettled);
  useEffect(() => { settledRef.current = onSettled; });

  const [turn] = useState((): FeedTurn => {
    const pageWidth = () => document.documentElement.clientWidth;
    let width = pageWidth();
    let current: Turn | null = null;
    let frame = 0;

    const cancel = () => {
      current = null;
      cancelAnimationFrame(frame);
    };

    /** One correction; true when none was needed. */
    const correct = (held: Turn, feed: Feed, scroller: HTMLElement): boolean => {
      if (held.atEnd) {
        const settled = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 1;
        if (!settled) feed.scrollToEnd();
        return settled;
      }
      if (!held.tile) return true;
      const { key } = held.tile;
      const row = feed.elementsCache.get(key);
      if (!row) {
        const index = Array.from({ length: feed.options.count }, (_, at) => feed.options.getItemKey(at)).indexOf(key);
        if (index < 0) return true;
        feed.scrollToIndex(index, { align: 'start' });
        return false;
      }
      const back = readerTileReturn(held.tile, scroller, row);
      if (!back) return true;
      readerTileRef.current = back.tile;
      if (Math.abs(back.shift) <= 1) return true;
      // Straight to the scroller: the virtualizer drops a second request for a
      // target it has reached, though the rows have moved since.
      scroller.scrollTop += back.shift;
      return false;
    };

    const step = () => {
      const feed = feedRef.current;
      const scroller = feed?.scrollElement;
      if (!current || !feed || !scroller) {
        cancel();
        return;
      }
      current.frames += 1;
      current.still = correct(current, feed, scroller) && current.laidOut ? current.still + 1 : 0;
      if (current.still < STILL_FRAMES && current.frames < MAX_FRAMES) {
        frame = requestAnimationFrame(step);
        return;
      }
      cancel();
      settledRef.current();
    };

    return {
      active: () => {
        const now = pageWidth();
        if (now !== width) {
          width = now;
          // Before the first rows there is no place to keep.
          if (isTouchViewport() && feedRef.current?.scrollElement) {
            // Turned again before it settled: still the first place.
            current = { atEnd: current?.atEnd ?? atEndRef.current, tile: current ? current.tile : readerTileRef.current, laidOut: false, frames: 0, still: 0 };
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(step);
          }
        }
        return current !== null;
      },
      laidOut: () => { if (current) current.laidOut = true; },
      atEnd: () => current?.atEnd ?? false,
      cancel,
    };
  });
  useEffect(() => turn.cancel, [turn]);
  return turn;
}
