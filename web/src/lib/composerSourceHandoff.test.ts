import { expect, test } from 'bun:test';
import { beginSourceHandoff, beginSourceUpload, sourceUploadState, subscribeSourceUpload, supersedeSourceHandoffs } from './composerSourceHandoff';

test('a late source result cannot complete a newer upload or leave a stale failure', () => {
  const states: string[] = [];
  const unsubscribe = subscribeSourceUpload(() => { states.push(sourceUploadState()); });
  try {
    const first = beginSourceUpload();
    const second = beginSourceUpload();
    first.finish(true);
    expect(first.isCurrent()).toBe(false);
    expect(sourceUploadState()).toBe('pending');
    second.finish(true);
    expect(sourceUploadState()).toBe('failed');
    const last = beginSourceUpload();
    const tile = beginSourceHandoff();
    last.finish(false);
    expect(tile()).toBe(true);
    expect(states).toEqual(['pending', 'failed', 'pending', 'idle']);
  } finally {
    unsubscribe();
    supersedeSourceHandoffs();
  }
});
