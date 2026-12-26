import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { cleanup, render, screen } from '@testing-library/react';
import { useKeyboardInsets, writeKeyboardInsets } from './useKeyboardInsets';

const root = document.documentElement;
const originalViewport = Object.getOwnPropertyDescriptor(window, 'visualViewport');

function viewport(height: number, offsetTop = 0): void {
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: { height, offsetTop, addEventListener: () => undefined, removeEventListener: () => undefined } });
}

function Page() {
  useKeyboardInsets();
  return (
    <>
      <div id="atelier-composer"><textarea aria-label="Prompt" /><input aria-label="Size" type="range" /></div>
      <main><input aria-label="Page field" /></main>
    </>
  );
}

function tap(target: Element, { dx = 0, dy = 0 } = {}): void {
  const start = new Event('touchstart', { bubbles: true });
  Object.defineProperty(start, 'touches', { value: [{ clientX: 50, clientY: 50 }] });
  target.dispatchEvent(start);
  const end = new Event('touchend', { bubbles: true });
  Object.defineProperty(end, 'changedTouches', { value: [{ clientX: 50 + dx, clientY: 50 + dy }] });
  target.dispatchEvent(end);
}

const originalMatchMedia = window.matchMedia.bind(window);
let phone = true;

beforeEach(() => {
  phone = true;
  window.matchMedia = ((query: string) => ({ matches: phone && query.includes('width < 768px') })) as typeof window.matchMedia;
  Object.defineProperty(root, 'clientHeight', { configurable: true, value: 714 });
  viewport(714);
});

afterEach(() => {
  cleanup();
  window.matchMedia = originalMatchMedia;
  mock.restore();
  Reflect.deleteProperty(root, 'clientHeight');
  Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
  if (originalViewport) Object.defineProperty(window, 'visualViewport', originalViewport);
});

describe('useKeyboardInsets', () => {
  test('keeps iPhone from zooming into a small field, only while it has focus', () => {
    spyOn(CSS, 'supports').mockImplementation(() => true);
    const meta = document.createElement('meta');
    meta.name = 'viewport';
    meta.content = 'width=device-width';
    document.head.append(meta);
    try {
      const view = render(<Page />);
      const field = screen.getByRole('textbox', { name: 'Page field' });
      field.focus();
      expect(meta.content).toBe('width=device-width, maximum-scale=1');
      field.blur();
      expect(meta.content).toBe('width=device-width');
      field.focus();
      view.unmount();
      expect(meta.content).toBe('width=device-width');
    } finally {
      meta.remove();
    }
  });

  test('publishes the height the keyboard covers, and takes it back', () => {
    viewport(384);
    const view = render(<Page />);
    expect(root.style.getPropertyValue('--keyboard-inset')).toBe('330px');
    expect(root.style.getPropertyValue('--keyboard-available-height')).toContain('384px');
    view.unmount();
    expect(root.style.getPropertyValue('--keyboard-inset')).toBe('');
  });

  test('focuses a tapped field on a sheet without letting the window scroll', () => {
    render(<Page />);
    const prompt = screen.getByLabelText('Prompt');
    const focus = spyOn(prompt, 'focus');
    tap(prompt);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(document.activeElement).toBe(prompt);
    tap(prompt);
    expect(focus).toHaveBeenCalledTimes(1);
  });

  test('leaves Safari its scroll where a surface does not rise: a tablet, a phone on its side', () => {
    phone = false;
    render(<Page />);
    const scrollTo = spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    tap(screen.getByLabelText('Prompt'));
    expect(document.activeElement).toBe(document.body);
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 268 });
    screen.getByLabelText('Prompt').focus();
    writeKeyboardInsets();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  test('leaves the end of a drag, a slider and a field in the page alone', () => {
    render(<Page />);
    tap(screen.getByLabelText('Prompt'), { dy: 40 });
    tap(screen.getByLabelText('Size'));
    tap(screen.getByLabelText('Page field'));
    expect(document.activeElement).toBe(document.body);
  });

  test('undoes a window scroll under a sheet and after typing, but not while a field in the page has focus', () => {
    render(<Page />);
    const scrollTo = spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 268 });
    screen.getByLabelText('Page field').focus();
    writeKeyboardInsets();
    expect(scrollTo).not.toHaveBeenCalled();
    screen.getByLabelText('Prompt').focus();
    writeKeyboardInsets();
    expect(scrollTo).toHaveBeenLastCalledWith(0, 0);
    scrollTo.mockClear();
    screen.getByLabelText('Prompt').blur();
    writeKeyboardInsets();
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });
});
