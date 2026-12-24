import { afterEach, expect, test } from 'bun:test';
import { useAtelierStore } from '../store/atelier';
import { installComposerPromptPersistence } from './composerPrompt';
import { bindSessionScope, resetSessionScopeForTests } from './sessionScope';
import { rollFromPins } from './wordLocks';

const textKey = 'atelier.composerPrompt.v1';
const rollKey = 'atelier.composerPrompt.v2';
const cacheScope = '11111111-1111-4111-8111-111111111111';
const prompt = 'a {{var::hair}}';
const roll = rollFromPins(prompt, 'template', 123, { 'hair#0': 'curl' });
let stop: (() => void) | undefined;

function restore(scope = cacheScope, selected?: string) {
  stop?.();
  resetSessionScopeForTests();
  useAtelierStore.setState(useAtelierStore.getInitialState());
  if (selected) useAtelierStore.getState().setDraft({ modelId: selected });
  bindSessionScope(scope);
  stop = installComposerPromptPersistence();
  return useAtelierStore.getState().draft;
}

afterEach(() => {
  stop?.();
  resetSessionScopeForTests();
  useAtelierStore.setState(useAtelierStore.getInitialState());
  sessionStorage.clear();
});

test('restore a v1 draft, save word and seed edits without a text change, then clear both formats', () => {
  sessionStorage.setItem(textKey, JSON.stringify({ cacheScope, prompt }));
  expect(restore().prompt).toBe(prompt);
  const { setDraft } = useAtelierStore.getState();
  setDraft({ roll });
  expect(sessionStorage.getItem(textKey)).toBeNull();
  expect(restore().roll).toEqual(roll);
  setDraft({ roll: { ...roll, seed: 456 } });
  expect(restore().roll?.seed).toBe(456);
  setDraft({ prompt: 'portrait of ' + prompt });
  const edited = restore();
  expect(edited.prompt).toBe('portrait of ' + prompt);
  expect(edited.roll).toEqual({ ...roll, templateId: null, seed: 456 });
  setDraft({ prompt: '' });
  expect(sessionStorage.getItem(rollKey)).toBeNull();
  expect(sessionStorage.getItem(textKey)).toBeNull();
  expect(restore().prompt).toBe('');
});

test('do not revive stale text, foreign rolls, invalid seeds or a lock for a different token', () => {
  const save = (value: unknown) => {
    sessionStorage.setItem(textKey, JSON.stringify({ cacheScope, prompt: 'stale' }));
    sessionStorage.setItem(rollKey, JSON.stringify({ cacheScope, prompt, roll: value }));
  };
  for (const invalid of [{ ...roll, seed: -1 }, { ...roll, seed: 0x1_0000_0000 }, { ...roll, locks: null },
    { ...roll, locks: [...roll.locks, ...roll.locks] }, { ...roll, locks: [{ ...roll.locks[0], listName: 'age' }] }]) {
    save(invalid);
    const draft = restore();
    expect(draft.prompt).toBe(prompt);
    expect(draft.roll).toBeUndefined();
    expect(sessionStorage.getItem(textKey)).toBeNull();
  }
  save(roll);
  expect(restore('22222222-2222-4222-8222-222222222222').prompt).toBe('');
  expect(sessionStorage.getItem(rollKey)).toBeNull();
  expect(sessionStorage.getItem(textKey)).toBeNull();
});

test('the restored draft requires its original model only while that same model stays selected', () => {
  restore(cacheScope, 'original');
  const { setDraft } = useAtelierStore.getState();
  setDraft({ prompt, roll, forkModelId: 'original' });
  expect(restore(cacheScope, 'original').forkModelId).toBe('original');
  expect(restore(cacheScope, 'chosen').forkModelId).toBeUndefined();
  expect(restore(cacheScope, 'original').forkModelId).toBe('original');
  setDraft({ modelId: 'chosen' });
  expect(useAtelierStore.getState().draft.forkModelId).toBeUndefined();
  expect(restore(cacheScope, 'original').forkModelId).toBeUndefined();
});
