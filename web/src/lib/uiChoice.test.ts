import { afterEach, expect, test } from 'bun:test';
import { lastTone, readRoom, readUi, saveUi } from './uiChoice';

afterEach(() => { localStorage.clear(); });

test('fresh storage opens the desk and explicit preferences still win', () => {
  localStorage.removeItem('atelier.ui');
  expect(readUi()).toBe('zoetrope');
  localStorage.setItem('atelier.ui', 'expired');
  expect(readUi()).toBe('classic');
  expect(saveUi('zoetrope')).toBe(true);
  expect(readUi()).toBe('zoetrope');
  expect(saveUi('classic')).toBe(true);
  expect(readUi()).toBe('classic');
});

test('the room and last picture are separate preferences', () => {
  localStorage.setItem('atelier.room', 'follow');
  localStorage.setItem('atelier.tone', 'white');
  expect(readRoom()).toBe('follow');
  expect(lastTone()).toBe('white');
  localStorage.setItem('atelier.room', 'unknown');
  localStorage.setItem('atelier.tone', 'follow');
  expect(readRoom()).toBeNull();
  expect(lastTone()).toBeNull();
});

test('blocked reads and writes leave Classic available', () => {
  const blocked = () => { throw new DOMException('blocked', 'SecurityError'); };
  const storage = {
    length: 0, key: blocked, getItem: blocked, setItem: blocked, removeItem: blocked, clear: blocked,
  };
  expect(readUi(storage)).toBe('classic');
  expect(readRoom(storage)).toBeNull();
  expect(lastTone(storage)).toBeNull();
  expect(saveUi('zoetrope', storage)).toBe(false);
  expect(saveUi('zoetrope', { ...storage, getItem: () => null, setItem: () => undefined })).toBe(false);
});
