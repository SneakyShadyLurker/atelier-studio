import { afterEach, expect, mock, test } from 'bun:test';
import { useAtelierStore } from '../store/atelier';
import { installComposerPromptPersistence } from './composerPrompt';
import { bindSessionScope, invalidateSessionScope, resetSessionScopeForTests } from './sessionScope';

const alice = '11111111-1111-4111-8111-111111111111';
const bob = '22222222-2222-4222-8222-222222222222';
const key = 'atelier.composerPrompt.v1';
const { setDraft } = useAtelierStore.getState();
let stop: (() => void) | undefined;

function openSession(scope: string): void {
  stop?.();
  resetSessionScopeForTests();
  setDraft({ prompt: '' });
  bindSessionScope(scope);
  stop = installComposerPromptPersistence();
}

afterEach(() => {
  stop?.();
  resetSessionScopeForTests();
  useAtelierStore.setState(useAtelierStore.getInitialState());
  sessionStorage.clear();
});

test('composer prompt restores the latest exact edit, including an Undo, and forgets a clear', () => {
  openSession(alice);
  const prompt = '  night sky\n🌌  ';
  setDraft({ prompt: 'first' });
  setDraft({ prompt, motionPrompt: 'elsewhere' });
  expect(JSON.parse(sessionStorage.getItem(key) ?? 'null')).toEqual({ cacheScope: alice, prompt });
  openSession(alice);
  expect(useAtelierStore.getState().draft.prompt).toBe(prompt);
  setDraft({ prompt: '' });
  expect(sessionStorage.getItem(key)).toBeNull();
  setDraft({ prompt });
  openSession(alice);
  expect(useAtelierStore.getState().draft.prompt).toBe(prompt);
  setDraft({ prompt: '' });
  openSession(alice);
  expect(useAtelierStore.getState().draft.prompt).toBe('');
});

test('composer prompt ignores an unbound or locked session and drops another account’s text', () => {
  stop = installComposerPromptPersistence();
  setDraft({ prompt: 'unbound' });
  expect(sessionStorage.getItem(key)).toBeNull();
  openSession(alice);
  setDraft({ prompt: 'private' });
  invalidateSessionScope();
  setDraft({ prompt: 'too late' });
  openSession(alice);
  expect(useAtelierStore.getState().draft.prompt).toBe('private');
  openSession(bob);
  expect(useAtelierStore.getState().draft.prompt).toBe('');
  expect(sessionStorage.getItem(key)).toBeNull();
});

test('composer prompt ignores corrupt storage and drops stale text on a failed write', () => {
  sessionStorage.setItem(key, '{');
  openSession(alice);
  expect(sessionStorage.getItem(key)).toBeNull();
  setDraft({ prompt: 'stale' });
  const original = sessionStorage.setItem.bind(sessionStorage);
  const write = mock(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  Object.defineProperty(sessionStorage, 'setItem', { configurable: true, value: write });
  try {
    setDraft({ count: 3 });
    expect(write).not.toHaveBeenCalled();
    setDraft({ prompt: 'current' });
    expect(useAtelierStore.getState().draft.prompt).toBe('current');
    expect(sessionStorage.getItem(key)).toBeNull();
    stop?.();
    setDraft({ prompt: 'after cleanup' });
    expect(write).toHaveBeenCalledTimes(1);
  } finally {
    Object.defineProperty(sessionStorage, 'setItem', { configurable: true, value: original });
  }
});

test('the tab restores the image lock with the rolled draft independently of the word seed', () => {
  openSession(alice);
  const roll = { seed: 126, templateId: null, locks: [] };
  const imageSeed = { value: 0, locked: true };
  setDraft({ prompt: 'A new day', roll, imageSeed });
  stop?.();
  setDraft({ prompt: '', roll: undefined, imageSeed: undefined });
  openSession(alice);
  expect(useAtelierStore.getState().draft).toMatchObject({ prompt: 'A new day', roll, imageSeed });
});

test('the tab restores an image lock on a plain sentence with no rolled words', () => {
  openSession(alice);
  const imageSeed = { value: 17, locked: true };
  setDraft({ prompt: 'Painted glass', roll: undefined, imageSeed });
  stop?.();
  setDraft({ prompt: '', imageSeed: undefined });
  openSession(alice);
  expect(useAtelierStore.getState().draft).toMatchObject({ prompt: 'Painted glass', imageSeed });
});
