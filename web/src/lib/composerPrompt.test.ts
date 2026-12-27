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

test('a reload keeps the prompts behind an Enhance rewrite, as text alone, for the same account', () => {
  const originalsKey = 'atelier.composerOriginals.v1';
  const { landEnhance, undoEnhance } = useAtelierStore.getState();
  openSession(alice);
  setDraft({ prompt: 'a {{var::era}} fox', provenance: { templateId: 't', rollSeed: 1, pins: {} } });
  landEnhance({ prompt: 'REWRITE' });
  expect(JSON.parse(sessionStorage.getItem(originalsKey) ?? 'null')).toEqual({
    cacheScope: alice, originals: ['a {{var::era}} fox'], rewrite: 'REWRITE',
  });
  // A reload: the store starts empty and the saved text comes back.
  const reload = (scope: string) => {
    stop?.();
    resetSessionScopeForTests();
    setDraft({ prompt: '', enhanced: undefined });
    bindSessionScope(scope);
    stop = installComposerPromptPersistence();
  };
  reload(alice);
  expect(useAtelierStore.getState().draft).toMatchObject({ prompt: 'REWRITE', enhanced: { rewrite: { prompt: 'REWRITE' } } });
  undoEnhance();
  expect(useAtelierStore.getState().draft.prompt).toBe('a {{var::era}} fox');
  expect(sessionStorage.getItem(originalsKey)).toBeNull();

  landEnhance({ prompt: 'REWRITE' });
  sessionStorage.setItem(originalsKey, JSON.stringify({ cacheScope: alice, originals: [7] }));
  reload(alice);
  expect(useAtelierStore.getState().draft.enhanced).toBeUndefined();
  landEnhance({ prompt: 'AGAIN' });
  reload(bob);
  expect(useAtelierStore.getState().draft.enhanced).toBeUndefined();
  expect(sessionStorage.getItem(originalsKey)).toBeNull();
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
