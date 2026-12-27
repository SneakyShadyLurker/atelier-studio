import { afterEach, expect, spyOn, test } from 'bun:test';
import { initialAtelierState, useAtelierStore } from '../store/atelier';
import { ENHANCE_MODE_STORAGE_KEY_PREFIX, loadEnhanceMode, saveEnhanceMode } from './enhanceMode';
import { bindSessionScope, invalidateSessionScope, resetSessionScopeForTests } from './sessionScope';

const alice = '11111111-1111-4111-8111-111111111111';
const bob = '22222222-2222-4222-8222-222222222222';

afterEach(() => {
  window.localStorage.clear();
  resetSessionScopeForTests();
});

test('Enhance generates until a person chooses otherwise, and the choice is theirs alone', () => {
  bindSessionScope(alice);
  expect(loadEnhanceMode()).toBe('generate');
  saveEnhanceMode('composer');
  expect(loadEnhanceMode()).toBe('composer');
  resetSessionScopeForTests();
  bindSessionScope(bob);
  expect(loadEnhanceMode()).toBe('generate');
  resetSessionScopeForTests();
  bindSessionScope(alice);
  expect(loadEnhanceMode()).toBe('composer');
  saveEnhanceMode('generate');
  expect(window.localStorage.length).toBe(0);
});

test('an unknown stored value, an unbound session and a locked one all mean the default', () => {
  saveEnhanceMode('composer');
  expect(window.localStorage.length).toBe(0);
  bindSessionScope(alice);
  window.localStorage.setItem(`${ENHANCE_MODE_STORAGE_KEY_PREFIX}:${alice}`, 'elsewhere');
  expect(loadEnhanceMode()).toBe('generate');
  saveEnhanceMode('composer');
  invalidateSessionScope();
  expect(loadEnhanceMode()).toBe('generate');
});

test('a browser that refuses to keep the choice is said so, because a reload would generate again', () => {
  bindSessionScope(alice);
  useAtelierStore.getState().setEnhanceMode('composer');
  expect(useAtelierStore.getState().toasts).toHaveLength(0);
  useAtelierStore.getState().setEnhanceMode('generate');
  const refuse = spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
  try {
    useAtelierStore.getState().setEnhanceMode('composer');
    expect(useAtelierStore.getState()).toMatchObject({ enhanceMode: 'composer', toasts: [{ tone: 'error' }] });
    expect(loadEnhanceMode()).toBe('generate');
  } finally {
    refuse.mockRestore();
    useAtelierStore.setState(initialAtelierState, true);
  }
});
