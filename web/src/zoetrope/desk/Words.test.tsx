import { afterEach, beforeEach, expect, test } from 'bun:test';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { PromptLibraryResponse } from '@atelier/shared';
import { resolveSentence } from '../../lib/sentence';
import { rollFromPins } from '../../lib/wordLocks';
import { initialAtelierState, useAtelierStore } from '../../store/atelier';
import { Words } from './Words';

const body = '{{var::lighting}} and {{var::lighting}}';
const library: PromptLibraryResponse = {
  templates: [], dimensions: [],
  variableLists: [{
    name: 'lighting', id: 'list', sortOrder: 0, createdAt: 0, updatedAt: 0,
    options: Array.from({ length: 10 }, (_, n) => ({
      id: 'i' + String(n), listId: 'list', value: 'Light ' + String(n), sortOrder: n, tagIds: [], weight: 1,
    })),
  }],
};
function Sample() {
  const [roll, change] = useState(() => rollFromPins(body, null, 11, { 'lighting#0': 'i0' }));
  const [preview, host] = useState<HTMLDivElement | null>(null);
  const sentence = resolveSentence(body, library, roll);
  return <>
    <Words shown={{ body, roll, sentence }} leadClass="opening" restClass="rest"
      leadLength={sentence.text.length} preview={preview} change={change} library={library} />
    <div ref={host} data-testid="preview" />
  </>;
}

beforeEach(() => { useAtelierStore.setState(initialAtelierState, true); });
afterEach(cleanup);

test('one tab stop, keyboard stepping and an unlock that keeps the shown value', () => {
  render(<Sample />);
  const [first, second] = screen.getAllByRole('spinbutton', { name: 'lighting' });
  if (!first || !second) throw new Error('Expected both lighting words');
  expect(first.tabIndex).toBe(0);
  expect(second.tabIndex).toBe(-1);
  act(() => { first.focus(); });
  fireEvent.keyDown(first, { key: 'ArrowDown' });
  expect(first.getAttribute('aria-valuetext')).toBe('Light 1, 2 of 10, locked');
  fireEvent.keyDown(first, { key: ' ' });
  expect(first.getAttribute('aria-valuetext')).toBe('Light 1, 2 of 10, unlocked');
  fireEvent.keyDown(first, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(second);
  expect(second.tabIndex).toBe(0);
  expect(first.tabIndex).toBe(-1);
});

test('filter on the keyboard, commit, and confirm a sweep of more than eight values', () => {
  render(<Sample />);
  const first = screen.getAllByRole('spinbutton')[0];
  if (!first) throw new Error('Missing opening word');
  fireEvent.keyDown(first, { key: '8' });
  const panel = within(screen.getByRole('dialog'));
  expect(panel.queryByRole('button', { name: 'Light 7' })).toBeNull();
  fireEvent.click(panel.getByRole('button', { name: 'Light 8' }));
  expect(first.textContent).toBe('Light 8');
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(first);
  fireEvent.click(screen.getByRole('button', { name: 'Queue one of each (10)' }));
  expect(useAtelierStore.getState().draft.rollQueue).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Queue 10 prompts' }));
  const queued = useAtelierStore.getState().draft.rollQueue;
  expect(queued).toHaveLength(10);
  expect(queued.every(item => !item.provenance && item.resolved === true)).toBe(true);
  expect(new Set(queued.map(item => item.text)).size).toBe(10);
});

test('wheel requires focus and consumes a burst just once, and drag suppresses the click', () => {
  render(<Sample />);
  const first = screen.getAllByRole('spinbutton')[0];
  if (!first) throw new Error('Missing opening word');
  const wheel = () => fireEvent.wheel(first, { deltaY: 28, cancelable: true });
  expect(wheel()).toBe(true);
  expect(first.textContent).toBe('Light 0');
  act(() => { first.focus(); });
  expect(wheel()).toBe(false);
  expect(wheel()).toBe(false);
  expect(first.textContent).toBe('Light 1');
  expect(screen.getByTestId('preview').textContent).toBe('Light 0lightingLight 2');
  const primary = { isPrimary: true, pointerId: 1, pointerType: 'mouse', button: 0 };
  fireEvent.pointerDown(first, { ...primary, clientY: 100 });
  fireEvent.pointerMove(first, { ...primary, clientY: 50 });
  fireEvent.pointerUp(first, primary);
  fireEvent.click(first, { detail: 1 });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(first.textContent).toBe('Light 3');
});
