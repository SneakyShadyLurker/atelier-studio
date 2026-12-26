import type { Batch, HistoryPage, Model } from '@atelier/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, mock, test } from 'bun:test';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { useAtelierStore } from '../../store/atelier';
import Sidebar from './index';

const originalMatchMedia = window.matchMedia.bind(window);
const history: HistoryPage<Batch> = { items: [], nextCursor: null };
const models: readonly Model[] = [{
  id: 'gpt-image-2.6-sunburst-cloud',
  name: 'GPT Image 2.6 Sunburst',
  backend: 'cloud',
  tag: 'cloud',
  latency: 'fast',
  supportedRatios: ['1:1'],
  pool: 'shared',
    concurrencyCapPerUser: 4,
    maxCountPerBatch: 4,
}];

function wrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return function TestWrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

function renderSidebar(historyPage: HistoryPage<Batch> = history, hasNextPage = false, options: {
  error?: string;
  isFetchNextPageError?: boolean;
  onLoadMore?: () => void;
  onRetry?: () => void;
} = {}) {
  useAtelierStore.setState({ q: 'portrait', view: { kind: 'unsorted' } });
  globalThis.fetch = mock(() => Response.json({
    items: [{ id: 'collection-1', name: 'Portraits', count: 1, archivedCount: 0, createdAt: 1 }],
    summary: {
      totalCount: 1,
      pinnedCount: 0,
      unsortedCount: 0,
      archivedTotalCount: 0,
      archivedPinnedCount: 0,
      archivedUnsortedCount: 0,
    },
  })) as unknown as typeof fetch;
  return render(
    <Sidebar
      history={historyPage}
      models={models}
      activeBatchId={null}
      historyQ="portrait"
      archivedCount={0}
      hasNextPage={hasNextPage}
      promptsEnabled
      onSelect={mock()}
      onSelectView={mock()}
      onClear={mock()}
      {...options}
    />,
    { wrapper: wrapper() },
  );
}

afterEach(() => {
  cleanup();
  mock.restore();
  window.matchMedia = originalMatchMedia;
  useAtelierStore.setState({ q: '', byokOpen: false });
});

describe('Sidebar landmarks and scroll zones', () => {
  test.each([
    { totalCount: 0, q: '', copy: 'Nothing here yet.' },
    { totalCount: 1, q: '', copy: 'No unsorted batches.' },
    { totalCount: 1, q: 'forest', copy: 'No prompts match "forest".' },
  ])('keeps empty Unsorted copy scoped to total=$totalCount and query=$q', async ({ totalCount, q, copy }) => {
    useAtelierStore.setState({ q, view: { kind: 'unsorted' } });
    globalThis.fetch = mock(() => Response.json({
      items: [],
      summary: { totalCount, pinnedCount: 0, unsortedCount: 0, archivedTotalCount: 0, archivedPinnedCount: 0, archivedUnsortedCount: 0 },
    })) as unknown as typeof fetch;
    render(<Sidebar history={history} models={models} activeBatchId={null} historyQ={q} archivedCount={0} promptsEnabled onSelect={mock()} onSelectView={mock()} onClear={mock()} />, { wrapper: wrapper() });
    expect(await screen.findByRole('heading', { name: copy })).toBeTruthy();
  });

  test('scopes the compact history error and preserves its exact body and Retry', () => {
    const onRetry = mock();
    renderSidebar(history, false, { error: 'History unavailable: try again.', onRetry });
    expect(screen.getByRole('heading', { name: 'Couldn’t load Unsorted.' })).toBeTruthy();
    expect(screen.getByText('History unavailable: try again.').tagName).toBe('P');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  test('keeps loaded rows and the pagination retry when loading an older page fails', () => {
    const onLoadMore = mock();
    renderSidebar({
      items: [{ id: 'batch-1', prompt: 'loaded batch', ratio: '1:1', modelId: 'm', modelLabel: 'M', createdAt: 1, collectionId: null, pinned: false, status: 'done', tiles: [] }],
      nextCursor: 'older',
    }, true, { error: 'History unavailable', isFetchNextPageError: true, onLoadMore });
    expect(screen.getByTestId('sidebar-virtual-list')).toBeTruthy();
    expect(screen.queryByText('History unavailable')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry loading more' }));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  test('places older-history pagination above the oldest-first virtual list', () => {
    renderSidebar({
      items: [{ id: 'batch-1', prompt: 'oldest', ratio: '1:1', modelId: 'm', modelLabel: 'M', createdAt: 1, collectionId: null, pinned: false, status: 'done', tiles: [] }],
      nextCursor: 'older',
    }, true);
    const list = screen.getByTestId('sidebar-virtual-list');
    const loadMore = screen.getByRole('button', { name: 'Load more' });
    expect(loadMore.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  test('keeps the header outside the rail body and the ways to the other views, with the footer, inside it', () => {
    renderSidebar();
    const aside = screen.getByRole('complementary');

    expect(aside.querySelector(':scope > header')).toBeTruthy();
    const body = screen.getByTestId('sidebar-rail-body');
    expect(body.parentElement).toBe(aside);
    const nav = screen.getByTestId('sidebar-rail-nav');
    expect(nav.parentElement).toBe(body);
    expect(nav.querySelector(':scope > footer')).toBeTruthy();
    expect(body.contains(screen.getByRole('navigation', { name: 'Library' }))).toBe(true);
    expect(body.contains(screen.getByTestId('sidebar-feed'))).toBe(true);
  });

  test('tags library and feed scroll zones', () => {
    renderSidebar();
    const aside = screen.getByRole('complementary');

    expect(aside.querySelectorAll('[data-zone="head"]').length).toBeGreaterThanOrEqual(2);
    expect(aside.querySelectorAll('[data-zone="body"]').length).toBeGreaterThanOrEqual(2);
    expect(aside.querySelector('[data-zone="entry"]')).toBeTruthy();
    expect(aside.querySelector('[data-zone="foot"]')).toBeTruthy();
  });

  test('virtualizes long history rails instead of mounting every batch', () => {
    const items = Array.from({ length: 100 }, (_, index): Batch => ({
      id: `batch-${index}`,
      prompt: `Prompt ${index}`,
      ratio: '1:1',
      modelId: 'gpt-image-2.6-sunburst-cloud',
      modelLabel: 'GPT Image 2.6 Sunburst',
      createdAt: index,
      collectionId: null,
      pinned: false,
      status: 'done',
      tiles: [{
        id: `tile-${index}`,
        seed: index,
        status: 'done',
        url: `/img/${index}.png`,
        ext: 'png',
        mime: 'image/png',
        completedAt: index,
      }],
    }));

    renderSidebar({ items, nextCursor: null });

    expect(screen.getAllByRole('button', { name: /Open batch:/ }).length).toBeLessThan(items.length);
    expect(screen.getByTestId('sidebar-virtual-list').style.height).toBe('7300px');
  });

  test('library search input exposes native search ergonomics', () => {
    const { container } = renderSidebar();

    const input = container.querySelector('input[aria-label="Search prompts"]');
    if (!input) throw new Error('Search input missing');
    expect(input.getAttribute('type')).toBe('search');
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(input.getAttribute('enterkeyhint')).toBe('search');
    expect(input.getAttribute('spellcheck')).toBe('false');
  });
});

describe('Sidebar search toggle', () => {
  test('opening search puts the caret in the field; pressing the toggle again closes it', async () => {
    renderSidebar();
    // The shared render starts with a query, which keeps the field open.
    act(() => { useAtelierStore.setState({ q: '' }); });
    const toggle = screen.getByRole('button', { name: 'Search prompts' });
    expect(document.querySelector('input[aria-label="Search prompts"]')).toBeNull();

    fireEvent.pointerDown(toggle);
    fireEvent.click(toggle);
    const input = await waitFor(() => {
      const field = document.querySelector<HTMLInputElement>('input[aria-label="Search prompts"]');
      if (!field) throw new Error('Search input missing');
      return field;
    });
    await waitFor(() => { expect(document.activeElement).toBe(input); });

    // The press blurs the empty field first; the click that follows must
    // still read as "close", not reopen what the blur just closed.
    fireEvent.pointerDown(toggle);
    fireEvent.blur(input);
    fireEvent.click(toggle);
    await waitFor(() => { expect(document.querySelector('input[aria-label="Search prompts"]')).toBeNull(); });
  });

  test('a press that never becomes a click does not swallow the next keyboard activation', async () => {
    renderSidebar();
    act(() => { useAtelierStore.setState({ q: '' }); });
    const toggle = screen.getByRole('button', { name: 'Search prompts' });
    const field = () => document.querySelector<HTMLInputElement>('input[aria-label="Search prompts"]');
    fireEvent.click(toggle);
    await waitFor(() => { expect(field()).not.toBeNull(); });

    // Pressed while open, then dragged off: the blur closes search and the
    // release lands elsewhere, so no click follows.
    fireEvent.pointerDown(toggle);
    const input = field();
    if (!input) throw new Error('Search input missing');
    fireEvent.blur(input);
    fireEvent.pointerUp(window);
    await waitFor(() => { expect(field()).toBeNull(); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); });

    // Enter or Space on the toggle arrives as a click with no press before it.
    fireEvent.click(toggle);
    await waitFor(() => { expect(field()).not.toBeNull(); });

    // A secondary button press is not a toggle press at all.
    fireEvent.pointerDown(toggle, { button: 2 });
    const reopened = field();
    if (!reopened) throw new Error('Search input missing');
    fireEvent.blur(reopened);
    await waitFor(() => { expect(field()).toBeNull(); });
    fireEvent.click(toggle);
    await waitFor(() => { expect(field()).not.toBeNull(); });
  });
});

describe('Sidebar search in the phone drawer', () => {
  const asPhone = () => {
    window.matchMedia = mock((query: string) => ({ matches: query.includes('width < 768px'), media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => true }));
  };

  test('gives the drawer to the matches, and Cancel brings the collections back', async () => {
    asPhone();
    renderSidebar();
    act(() => { useAtelierStore.setState({ q: '' }); });
    await screen.findByRole('button', { name: /^Portraits/ });
    fireEvent.focus(screen.getByLabelText('Search prompts'));
    expect(screen.queryByRole('button', { name: /^Portraits/ })).toBeNull();
    expect(screen.queryByTestId('sidebar-rail-nav')).toBeNull();
    expect(screen.getByTestId('sidebar-feed')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: /^Portraits/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Settings' })).toBeTruthy();
  });

  test('Cancel clears a search the drawer was closed on', () => {
    asPhone();
    renderSidebar();
    act(() => { useAtelierStore.setState({ q: 'owl' }); });
    expect(screen.queryByTestId('sidebar-rail-nav')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(useAtelierStore.getState().q).toBe('');
    expect(screen.getByTestId('sidebar-rail-nav')).toBeTruthy();
  });

  test('offers no field where there is no list to filter', () => {
    asPhone();
    renderSidebar();
    act(() => { useAtelierStore.setState({ view: { kind: 'prompts' }, q: '' }); });
    expect(screen.queryByLabelText('Search prompts')).toBeNull();
    expect(screen.getByTestId('sidebar-rail-nav')).toBeTruthy();
  });
});

describe('Sidebar inline edit cancellation', () => {
  test('blurring collection create into Cancel cancels instead of committing', async () => {
    window.matchMedia = mock((query: string) => ({
      matches: query.includes('width < 768px'),
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => true,
    }));
    const fetchMock = mock((input: RequestInfo | URL, _init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/collections')) {
        return Response.json({
          items: [{ id: 'collection-1', name: 'Portraits', count: 1, archivedCount: 0, createdAt: 1 }],
          summary: {
            totalCount: 1,
            pinnedCount: 0,
            unsortedCount: 0,
            archivedTotalCount: 0,
            archivedPinnedCount: 0,
            archivedUnsortedCount: 0,
          },
        });
      }
      throw new Error(`Unexpected ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(
      <Sidebar
        history={history}
        models={models}
        activeBatchId={null}
        historyQ=""
        archivedCount={0}
        promptsEnabled
        onSelect={mock()}
        onSelectView={mock()}
      onClear={mock()}
      />,
      { wrapper: wrapper() },
    );

    fireEvent.click(await screen.findByRole('button', { name: 'New collection' }));
    const input = screen.getByLabelText('Collection name');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'Draft collection' } });
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(cancel.getAttribute('data-cancel-inline')).toBe('true');

    fireEvent.focusOut(input, { relatedTarget: cancel });
    fireEvent.click(cancel);

    await waitFor(() => {
      const postCalls = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');
      expect(postCalls).toHaveLength(0);
    });
  });
});
