import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { cleanup, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { useDragDismiss, type DismissEdge } from './useDragDismiss';

function Sheet({ edge, onDismiss, enabled = true }: { edge?: DismissEdge; onDismiss: () => void; enabled?: boolean }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useDragDismiss(ref, { enabled, edge, onDismiss });
  return (
    <div ref={ref} data-testid="sheet">
      <div data-testid="list" style={{ overflowY: 'auto' }}>rows</div>
      <input aria-label="Name" />
      <div style={{ touchAction: 'none' }}><span data-testid="box" /></div>
    </div>
  );
}

let clock = 0;
const realNow = performance.now.bind(performance);

function touch(target: Element, type: string, x: number, y: number): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : [{ identifier: 1, clientX: x, clientY: y }] });
  target.dispatchEvent(event);
  return event;
}

/** Drags in even steps; `ms` per step sets the speed. */
function drag(target: Element, dx: number, dy: number, ms: number): Event {
  let last = touch(target, 'touchstart', 200, 200);
  for (let step = 1; step <= 10; step += 1) {
    clock += ms;
    last = touch(target, 'touchmove', 200 + (dx * step) / 10, 200 + (dy * step) / 10);
  }
  return last;
}

function sized(element: HTMLElement, name: string, value: number): void {
  Object.defineProperty(element, name, { configurable: true, value });
}

describe('useDragDismiss', () => {
  beforeEach(() => {
    clock = 1000;
    performance.now = () => clock;
  });

  afterEach(() => {
    cleanup();
    performance.now = realNow;
  });

  test('follows the finger and leaves past a third of the sheet', () => {
    const onDismiss = mock();
    render(<Sheet onDismiss={onDismiss} />);
    const sheet = screen.getByTestId('sheet');
    sized(sheet, 'offsetHeight', 300);
    const move = drag(sheet, 0, 140, 100);
    expect(move.defaultPrevented).toBe(true);
    expect(sheet.style.transform).toBe('translateY(132px)');
    touch(sheet, 'touchend', 0, 0);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  test('a control with gestures of its own is never the start of a drag', () => {
    const onDismiss = mock();
    render(<Sheet onDismiss={onDismiss} />);
    sized(screen.getByTestId('sheet'), 'offsetHeight', 300);
    const box = screen.getByTestId('box');
    expect(drag(box, 0, 200, 5).defaultPrevented).toBe(false);
    touch(box, 'touchend', 0, 0);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  test('a short slow drag settles back, a short flick leaves', async () => {
    const onDismiss = mock();
    render(<Sheet onDismiss={onDismiss} />);
    const sheet = screen.getByTestId('sheet');
    sized(sheet, 'offsetHeight', 400);
    drag(sheet, 0, 40, 100);
    touch(sheet, 'touchend', 0, 0);
    expect(onDismiss).not.toHaveBeenCalled();
    await new Promise((resolve) => { requestAnimationFrame(resolve); });
    expect(sheet.style.transform).toBe('');
    drag(sheet, 0, 60, 5);
    touch(sheet, 'touchend', 0, 0);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  test('never takes a scroll: not upwards, not sideways, not while the list can still scroll', () => {
    const onDismiss = mock();
    render(<Sheet onDismiss={onDismiss} />);
    const sheet = screen.getByTestId('sheet');
    const list = screen.getByTestId('list');
    sized(sheet, 'offsetHeight', 300);
    sized(list, 'scrollHeight', 900);
    sized(list, 'clientHeight', 200);
    list.scrollTop = 40;
    expect(drag(list, 0, 200, 5).defaultPrevented).toBe(false);
    expect(drag(sheet, 0, -200, 5).defaultPrevented).toBe(false);
    expect(drag(sheet, 200, 40, 5).defaultPrevented).toBe(false);
    touch(sheet, 'touchend', 0, 0);
    expect(onDismiss).not.toHaveBeenCalled();
    list.scrollTop = 0;
    expect(drag(list, 0, 200, 5).defaultPrevented).toBe(true);
  });

  test('leaves the caret of a focused field alone', () => {
    const onDismiss = mock();
    render(<Sheet onDismiss={onDismiss} />);
    const field = screen.getByLabelText('Name');
    field.focus();
    expect(drag(field, 0, 200, 5).defaultPrevented).toBe(false);
  });

  test('the drawer leaves to the left', () => {
    const onDismiss = mock();
    render(<Sheet edge="left" onDismiss={onDismiss} />);
    const sheet = screen.getByTestId('sheet');
    sized(sheet, 'offsetWidth', 320);
    drag(sheet, -140, 0, 100);
    expect(sheet.style.transform).toBe('translateX(-132px)');
    touch(sheet, 'touchend', 0, 0);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  test('does nothing while disabled', () => {
    const onDismiss = mock();
    render(<Sheet onDismiss={onDismiss} enabled={false} />);
    expect(drag(screen.getByTestId('sheet'), 0, 200, 5).defaultPrevented).toBe(false);
  });
});
