import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { Virtualizer } from '@tanstack/react-virtual';
import { useFeedTurn } from './useFeedTurn';

const root = document.documentElement;
const realMatchMedia = window.matchMedia.bind(window);
const width = (value: number) => { Object.defineProperty(root, 'clientWidth', { configurable: true, value }); };
const frames = (count: number) => act(async () => {
  for (let index = 0; index < count; index += 1) await new Promise((resolve) => { requestAnimationFrame(resolve); });
});

function feed(fromEnd: number) {
  const scroller = document.createElement('div');
  Object.defineProperties(scroller, { scrollHeight: { value: 1000 + fromEnd }, clientHeight: { value: 1000 } });
  const scrollToEnd = mock();
  return { scrollToEnd, instance: { scrollElement: scroller, elementsCache: new Map(), scrollToEnd } as unknown as Virtualizer<HTMLDivElement, Element> };
}

function setup(instance: Virtualizer<HTMLDivElement, Element> | null) {
  const onSettled = mock();
  const feedRef = { current: instance };
  const view = renderHook(() => useFeedTurn({ feedRef, atEndRef: { current: true }, readerTileRef: { current: null }, onSettled }));
  return { turn: view.result.current, onSettled };
}

describe('useFeedTurn', () => {
  beforeEach(() => {
    width(390);
    window.matchMedia = ((query: string) => ({ matches: query === '(hover: none)', addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    cleanup();
    window.matchMedia = realMatchMedia;
    Reflect.deleteProperty(root, 'clientWidth');
  });

  test('holds from the first sign of a turn until the rows are laid out and still', async () => {
    const { instance } = feed(0);
    const { turn, onSettled } = setup(instance);
    expect(turn.active()).toBe(false);
    width(844);
    expect(turn.active()).toBe(true);
    expect(turn.atEnd()).toBe(true);
    await frames(8);
    expect(turn.active(), 'the rows are not laid out yet').toBe(true);
    turn.laidOut();
    await frames(8);
    expect(turn.active()).toBe(false);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  test('gives up on a feed that will not come back, and at once when the reader takes over', async () => {
    const { instance, scrollToEnd } = feed(500);
    const { turn, onSettled } = setup(instance);
    width(844);
    turn.active();
    turn.cancel();
    expect(turn.active(), 'the same turn starts nothing again').toBe(false);
    await frames(3);
    expect(scrollToEnd).not.toHaveBeenCalled();
    width(390);
    turn.active();
    turn.laidOut();
    await frames(70);
    expect(scrollToEnd).toHaveBeenCalled();
    expect(turn.active()).toBe(false);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  test('a turn before the first rows arrive holds nothing', () => {
    const { turn } = setup(null);
    width(844);
    expect(turn.active()).toBe(false);
  });
});
