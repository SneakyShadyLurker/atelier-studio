import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, renderHook } from '@testing-library/react';
import { createElement, type PropsWithChildren } from 'react';
import { APP_VIEW_PROMPTS, APP_VIEW_SETTINGS, APP_VIEW_UNSORTED, SETTINGS_SECTIONS, settingsView, useAtelierStore } from './atelier';
import { parseUrlState, serializeUrlState, useUrlState } from './urlState';

describe('prompt library URL state', () => {
  test('parse ?view=prompts to prompts view', () => {
    expect(parseUrlState(new URLSearchParams('view=prompts')).view).toEqual(APP_VIEW_PROMPTS);
  });

  test('serialize prompts view to ?view=prompts', () => {
    expect(serializeUrlState(APP_VIEW_PROMPTS, '')).toContain('view=prompts');
  });

  test('round-trip prompts view', () => {
    const serialized = serializeUrlState(APP_VIEW_PROMPTS, '');

    expect(parseUrlState(new URLSearchParams(serialized)).view).toEqual(APP_VIEW_PROMPTS);
  });

  test('parse ?view=prompts preserves q', () => {
    expect(parseUrlState(new URLSearchParams('view=prompts&q=cat')).q).toBe('cat');
  });
});

describe('settings URL state', () => {
  function wrapper(client: QueryClient) {
    return function TestWrapper({ children }: PropsWithChildren) {
      return createElement(QueryClientProvider, { client }, children);
    };
  }

  function installUrl(search: string): void {
    if (window.location.origin === 'null') window.location.href = 'http://localhost/';
    window.history.replaceState({}, '', `http://localhost/${search}`);
  }

  afterEach(() => {
    cleanup();
    installUrl('');
    useAtelierStore.setState({ view: APP_VIEW_UNSORTED, q: '' });
  });

  test('every section round-trips; the first one needs no parameter', () => {
    for (const section of SETTINGS_SECTIONS) {
      const search = serializeUrlState(settingsView(section), '');
      expect(parseUrlState(new URLSearchParams(search)).view).toEqual(settingsView(section));
    }
    expect(serializeUrlState(APP_VIEW_SETTINGS, '')).toBe('?view=settings');
    expect(serializeUrlState(settingsView('providers'), '')).toBe('?view=settings&section=providers');
    expect(parseUrlState(new URLSearchParams('view=settings&section=nope')).view).toEqual(APP_VIEW_SETTINGS);
  });

  test('an old ?view=text-models link opens Text models in Settings', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    installUrl('?view=text-models');
    renderHook(() => { useUrlState(); }, { wrapper: wrapper(client) });
    expect(useAtelierStore.getState().view).toEqual(settingsView('text-models'));
    expect(window.location.search).toBe('?view=settings&section=text-models');
  });

  test('someone who is not a text admin is moved off a section for everyone, once that is known', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    installUrl('?view=settings&section=providers');
    const { rerender } = renderHook(({ gated }) => { useUrlState(false, gated); }, { wrapper: wrapper(client), initialProps: { gated: false } });
    expect(useAtelierStore.getState().view).toEqual(settingsView('providers'));
    rerender({ gated: true });
    expect(useAtelierStore.getState().view).toEqual(settingsView('text-models'));
    expect(window.location.search).toBe('?view=settings&section=text-models');
  });

  test('a person’s own section stays put for someone who is not a text admin', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    installUrl('?view=settings&section=appearance');
    renderHook(() => { useUrlState(true, true); }, { wrapper: wrapper(client) });
    expect(useAtelierStore.getState().view).toEqual(settingsView('appearance'));
  });

  test('a gated Prompt Library visit still falls back to Unsorted', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    installUrl('?view=prompts');
    renderHook(() => { useUrlState(true); }, { wrapper: wrapper(client) });
    expect(useAtelierStore.getState().view).toEqual(APP_VIEW_UNSORTED);
    expect(window.location.search).toBe('');
  });
});
