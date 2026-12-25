import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, mock, test } from 'bun:test';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import type { ModelResolutionPutRequest, ModelResolutionSetting } from '@atelier/shared';
import { useAtelierStore } from '../../store/atelier';
import { fixtureModels } from '../../../test/fixtures/models';
import { byokKeys } from '../../api/keys';
import { useDeleteKey } from '../../hooks/useDeleteKey';
import { useSetKey } from '../../hooks/useSetKey';
import GoogleKey from './GoogleKey';
import ImageModels from './ImageModels';

function urlOf(input: RequestInfo | URL): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
}

function wrapper(client: QueryClient) {
  return function TestWrapper({ children }: PropsWithChildren) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

// The client of the last renderSteps/renderResolution, so a test can wait
// for its reads to settle before asserting that a section stayed hidden.
let renderedClient: QueryClient | undefined;

async function settled(): Promise<void> {
  await waitFor(() => { expect(renderedClient?.isFetching()).toBe(0); });
}

function putCalls(fetchMock: ReturnType<typeof mock>) {
  return fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'PUT');
}

afterEach(() => {
  cleanup();
  mock.restore();
  window.localStorage.clear();
  useAtelierStore.setState({ toasts: [], byokOpen: false });
});

// Everything a test does not name: no image model a key unlocks, no per-model
// settings, no MOSS.
function otherAnswer(url: string): Response {
  if (url.endsWith('/api/models')) return Response.json(fixtureModels.filter((model) => model.pool !== 'byok'));
  if (url.includes('/settings/moss-fast-mode')) return Response.json({ available: false, enabled: false });
  if (url.includes('/settings/model-steps')) return Response.json({ models: [], min: 1, max: 100 });
  if (url.includes('/settings/model-resolution')) return Response.json({ options: ['4mp', '8mp', '16mp'], models: [] });
  return Response.json({ error: 'not found' }, { status: 404 });
}

const STEPS_MODELS = [
  { modelId: 'test-alpha', name: 'Test Alpha', defaultSteps: 8, steps: null },
  { modelId: 'moss-base', name: 'MOSS Base', defaultSteps: 50, steps: 30 },
];

function renderSteps(
  models: readonly unknown[] = STEPS_MODELS,
  putStatus = 200,
  mossAvailable = true,
  holdModeSave?: Promise<void>,
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  let current = { models, min: 1, max: 100 };
  let mode = { available: mossAvailable, enabled: false };
  globalThis.fetch = mock((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/settings/moss-fast-mode')) {
      if (init?.method !== 'PUT') return Response.json(mode);
      return Promise.resolve(holdModeSave).then(() => {
        if (putStatus !== 200) return Response.json({ error: 'boom' }, { status: putStatus });
        mode = { ...mode, ...(JSON.parse(init.body as string) as { enabled: boolean }) };
        return Response.json(mode);
      });
    }
    if (url.includes('/settings/model-steps')) {
      if (init?.method === 'PUT') {
        if (putStatus !== 200) return Response.json({ error: 'boom' }, { status: putStatus });
        const modelId = decodeURIComponent(url.split('/').pop() ?? '');
        const { steps } = JSON.parse(init.body as string) as { steps: number | null };
        current = {
          ...current,
          models: (current.models as typeof STEPS_MODELS).map((m) => (m.modelId === modelId
            ? { ...m, steps: steps === m.defaultSteps ? null : steps }
            : m)),
        };
      }
      return Response.json(current);
    }
    return otherAnswer(url);
  }) as unknown as typeof fetch;
  renderedClient = client;
  render(<ImageModels />, { wrapper: wrapper(client) });
  return globalThis.fetch as unknown as ReturnType<typeof mock>;
}

function inputValue(element: HTMLElement): string {
  if (!(element instanceof HTMLInputElement)) throw new Error('expected an input');
  return element.value;
}

describe('ImageModels steps', () => {
  test('MOSS fast mode locks during save and leaves independent model edits intact', async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const fetchMock = renderSteps(STEPS_MODELS, 200, true, pending);
    const toggle = await screen.findByRole('switch', { name: 'MOSS fast mode' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText('Caps the MOSS models at 16 steps. Your counts below stay saved.')).toBeTruthy();
    fireEvent.click(toggle);
    await waitFor(() => {
      // Busy, never disabled: the switch just pressed keeps keyboard focus.
      expect(toggle.getAttribute('aria-busy')).toBe('true');
      expect(toggle.hasAttribute('disabled')).toBe(false);
      expect(toggle.getAttribute('aria-checked')).toBe('true');
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/settings/moss-fast-mode',
        expect.objectContaining({ method: 'PUT', body: JSON.stringify({ enabled: true }) }),
      );
    });
    const moss = screen.getByRole('spinbutton', { name: /^Steps for MOSS Base/ });
    expect(inputValue(moss)).toBe('30');
    fireEvent.change(moss, { target: { value: '12' } });
    fireEvent.blur(moss);
    await waitFor(() => { expect(putCalls(fetchMock)).toHaveLength(2); });
    release();
    await waitFor(() => {
      expect(toggle.getAttribute('aria-busy')).toBeNull();
      expect(toggle.getAttribute('aria-checked')).toBe('true');
      expect(inputValue(moss)).toBe('12');
    });
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(toggle.getAttribute('aria-checked')).toBe('false');
      expect(putCalls(fetchMock)).toHaveLength(3);
    });
    expect(inputValue(moss)).toBe('12');
  });

  test('MOSS fast mode rolls back and reports a failed save', async () => {
    renderSteps(STEPS_MODELS, 500);
    const toggle = await screen.findByRole('switch', { name: 'MOSS fast mode' });
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(useAtelierStore.getState().toasts.some((toast) => toast.tone === 'error')).toBe(true);
      expect(toggle.getAttribute('aria-checked')).toBe('false');
      expect(toggle.getAttribute('aria-busy')).toBeNull();
    });
  });

  test('hides fast mode when only non-MOSS models are visible', async () => {
    renderSteps(STEPS_MODELS.slice(0, 1), 200, false);
    expect(await screen.findByRole('region', { name: 'Local models' })).toBeTruthy();
    await settled();
    expect(screen.queryByRole('switch', { name: 'MOSS fast mode' })).toBeNull();
  });

  test('each model shows its count; a changed one names its default and offers Reset', async () => {
    renderSteps();
    const alpha = await screen.findByRole('group', { name: 'Test Alpha' });
    const moss = screen.getByRole('group', { name: 'MOSS Base' });
    expect(inputValue(within(alpha).getByRole('spinbutton', { name: 'Steps for Test Alpha, 1 to 100, default 8' }))).toBe('8');
    expect(inputValue(within(moss).getByRole('spinbutton', { name: 'Steps for MOSS Base, 1 to 100, default 50' }))).toBe('30');
    expect(within(alpha).queryByRole('button')).toBeNull();
    expect(within(alpha).queryByText(/^Default/)).toBeNull();
    expect(within(moss).getByText('Default 50')).toBeTruthy();
    expect(within(moss).getByRole('button', { name: 'Reset MOSS Base to its defaults' })).toBeTruthy();
  });

  test('Escape puts the stored count back without a request', async () => {
    const fetchMock = renderSteps();
    const alpha = await screen.findByRole('spinbutton', { name: /^Steps for Test Alpha/ });
    alpha.focus();
    fireEvent.change(alpha, { target: { value: '12' } });
    fireEvent.keyDown(alpha, { key: 'Escape' });
    await waitFor(() => { expect(inputValue(alpha)).toBe('8'); });
    expect(document.activeElement === alpha).toBe(false);
    // The next edit is an edit again, not a discarded one.
    alpha.focus();
    fireEvent.change(alpha, { target: { value: '12' } });
    fireEvent.keyDown(alpha, { key: 'Enter' });
    await waitFor(() => { expect(putCalls(fetchMock)).toHaveLength(1); });
  });

  test('Reset from the keyboard hands focus to the model’s step field', async () => {
    renderSteps();
    const reset = await screen.findByRole('button', { name: 'Reset MOSS Base to its defaults' });
    reset.focus();
    fireEvent.click(reset);
    const moss = screen.getByRole('spinbutton', { name: /^Steps for MOSS Base/ });
    expect(document.activeElement === moss).toBe(true);
    await waitFor(() => { expect(screen.queryByRole('button', { name: 'Reset MOSS Base to its defaults' })).toBeNull(); });
    await settled();
    // The save it waits for never disables the field, so focus stays.
    expect(document.activeElement === moss).toBe(true);
  });

  test('commits an edit on Enter and on blur', async () => {
    const fetchMock = renderSteps();
    const alpha = await screen.findByRole('spinbutton', { name: /^Steps for Test Alpha/ });
    fireEvent.change(alpha, { target: { value: '12' } });
    fireEvent.keyDown(alpha, { key: 'Enter' });
    fireEvent.blur(alpha);
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/settings/model-steps/test-alpha',
        expect.objectContaining({ method: 'PUT', body: JSON.stringify({ steps: 12 }) }),
      );
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Reset Test Alpha to its defaults' })).toBeTruthy();
    });
  });

  test('invalid or out-of-range input reverts without a request', async () => {
    const fetchMock = renderSteps();
    const alpha = await screen.findByRole('spinbutton', { name: /^Steps for Test Alpha/ });
    for (const value of ['0', '101', '', '7.5']) {
      fireEvent.change(alpha, { target: { value } });
      fireEvent.blur(alpha);
      expect(inputValue(alpha)).toBe('8');
    }
    expect(putCalls(fetchMock)).toHaveLength(0);
  });

  test('Reset sends null', async () => {
    const fetchMock = renderSteps();
    fireEvent.click(await screen.findByRole('button', { name: 'Reset MOSS Base to its defaults' }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/settings/model-steps/moss-base',
        expect.objectContaining({ method: 'PUT', body: JSON.stringify({ steps: null }) }),
      );
    });
    await waitFor(() => {
      expect(inputValue(screen.getByRole('spinbutton', { name: /^Steps for MOSS Base/ }))).toBe('50');
    });
  });

  test('Reset over a pending edit discards it instead of saving it', async () => {
    const fetchMock = renderSteps();
    const moss = await screen.findByRole('spinbutton', { name: /^Steps for MOSS Base/ });
    moss.focus();
    fireEvent.change(moss, { target: { value: '40' } });
    const reset = screen.getByRole('button', { name: 'Reset MOSS Base to its defaults' });
    // Prevented mousedown keeps focus in the input, so its blur cannot commit 40 first.
    expect(fireEvent.mouseDown(reset)).toBe(false);
    fireEvent.click(reset);
    await waitFor(() => {
      expect(inputValue(screen.getByRole('spinbutton', { name: /^Steps for MOSS Base/ }))).toBe('50');
    });
    expect(putCalls(fetchMock).map(([, init]) => (init as RequestInit).body)).toEqual([JSON.stringify({ steps: null })]);
  });

  test('a failure still toasts when another row saved meanwhile', async () => {
    renderSteps();
    let failAlpha: (() => void) | undefined;
    const steps = { models: STEPS_MODELS, min: 1, max: 100 };
    globalThis.fetch = mock((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (init?.method === 'PUT' && url.endsWith('/test-alpha')) {
        return new Promise<Response>((resolve) => {
          failAlpha = () => { resolve(Response.json({ error: 'boom' }, { status: 500 })); };
        });
      }
      return Response.json(steps);
    }) as unknown as typeof fetch;
    const alpha = await screen.findByRole('spinbutton', { name: /^Steps for Test Alpha/ });
    fireEvent.change(alpha, { target: { value: '20' } });
    fireEvent.blur(alpha);
    await waitFor(() => { expect(failAlpha).toBeDefined(); });
    const moss = screen.getByRole('spinbutton', { name: /^Steps for MOSS Base/ });
    fireEvent.change(moss, { target: { value: '35' } });
    fireEvent.blur(moss);
    failAlpha?.();
    await waitFor(() => {
      expect(useAtelierStore.getState().toasts.some((toast) => toast.tone === 'error')).toBe(true);
    });
  });

  test('a failed save rolls back and shows an error toast', async () => {
    renderSteps(STEPS_MODELS, 500);
    const alpha = await screen.findByRole('spinbutton', { name: /^Steps for Test Alpha/ });
    fireEvent.change(alpha, { target: { value: '20' } });
    fireEvent.blur(alpha);
    await waitFor(() => {
      expect(useAtelierStore.getState().toasts.some((toast) => toast.tone === 'error')).toBe(true);
    });
    await waitFor(() => {
      expect(inputValue(screen.getByRole('spinbutton', { name: /^Steps for Test Alpha/ }))).toBe('8');
    });
  });

  test('is hidden when the user has no models', async () => {
    renderSteps([], 200, false);
    await waitFor(() => {
      expect((globalThis.fetch as unknown as ReturnType<typeof mock>).mock.calls.some(([url]) => String(url).includes('/settings/model-steps'))).toBe(true);
    });
    await settled();
    expect(screen.queryByRole('region', { name: 'Local models' })).toBeNull();
    expect(screen.queryByRole('spinbutton')).toBeNull();
  });
});

const H3_RESOLUTION: ModelResolutionSetting = {
  modelId: 'minimax-h3-image', name: 'MiniMax H3 Image', defaultTextToImage: '16mp', textToImage: null, defaultReference: '4mp', reference: null,
  outputLongEdge: 2048, downscale: true,
};
const RESOLUTION_MODELS: readonly ModelResolutionSetting[] = [H3_RESOLUTION];
const TEXT_ONLY_RESOLUTION_MODELS: readonly ModelResolutionSetting[] = [
  { modelId: 'text-only', name: 'Text Only', defaultTextToImage: '8mp', textToImage: '4mp', defaultReference: null, reference: null, outputLongEdge: null, downscale: false },
];

function renderResolution(models: readonly ModelResolutionSetting[] = RESOLUTION_MODELS, putStatus = 200) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  let current = { options: ['4mp', '8mp', '16mp'], models };
  globalThis.fetch = mock((input: RequestInfo | URL, init?: RequestInit) => {
    const url = urlOf(input);
    if (url.includes('/settings/model-resolution')) {
      if (init?.method === 'PUT') {
        if (putStatus !== 200) return Response.json({ error: 'boom' }, { status: putStatus });
        const modelId = decodeURIComponent(url.split('/').pop() ?? '');
        const body = JSON.parse(init.body as string) as ModelResolutionPutRequest;
        current = {
          ...current,
          models: current.models.map((m) => (m.modelId === modelId
            ? {
                ...m,
                ...(body.textToImage !== undefined ? { textToImage: body.textToImage === m.defaultTextToImage ? null : body.textToImage } : {}),
                ...(body.reference !== undefined ? { reference: body.reference === m.defaultReference ? null : body.reference } : {}),
                ...(body.downscale !== undefined ? { downscale: body.downscale } : {}),
              }
            : m)),
        };
      }
      return Response.json(current);
    }
    return otherAnswer(url);
  }) as unknown as typeof fetch;
  renderedClient = client;
  render(<ImageModels />, { wrapper: wrapper(client) });
  return globalThis.fetch as unknown as ReturnType<typeof mock>;
}

function resolutionPuts(fetchMock: ReturnType<typeof mock>): unknown[] {
  return putCalls(fetchMock).map(([, init]) => JSON.parse((init as RequestInit).body as string) as unknown);
}

describe('ImageModels sizes', () => {
  test('a model lists its sizes with their defaults marked, and no Reset', async () => {
    renderResolution();
    const entry = await screen.findByRole('group', { name: 'MiniMax H3 Image' });
    expect(within(entry).getByText('Size')).toBeTruthy();
    expect(within(entry).getByText('Size with reference pictures')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Size for MiniMax H3 Image, currently 16 MP (default)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Size with reference pictures for MiniMax H3 Image, currently 4 MP (default)' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reset MiniMax H3 Image to its defaults' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /^Size for MiniMax H3 Image/ }));
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['4 MP', '8 MP', '16 MP (default)']);
  });

  test('choosing a text-to-image size saves only that mode', async () => {
    const fetchMock = renderResolution();
    fireEvent.click(await screen.findByRole('button', { name: /^Size for MiniMax H3 Image/ }));
    fireEvent.click(screen.getByRole('option', { name: '8 MP' }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/settings/model-resolution/minimax-h3-image',
        expect.objectContaining({ method: 'PUT', body: JSON.stringify({ textToImage: '8mp' }) }),
      );
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Size for MiniMax H3 Image, currently 8 MP' })).toBeTruthy();
    });
    expect(screen.getByRole('button', { name: 'Reset MiniMax H3 Image to its defaults' })).toBeTruthy();
  });

  test('choosing a reference size saves only that mode, and the default saves null', async () => {
    const fetchMock = renderResolution();
    fireEvent.click(await screen.findByRole('button', { name: /^Size with reference pictures/ }));
    fireEvent.click(screen.getByRole('option', { name: '16 MP' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Size with reference pictures for MiniMax H3 Image, currently 16 MP' })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /^Size with reference pictures/ }));
    fireEvent.click(screen.getByRole('option', { name: '4 MP (default)' }));
    await waitFor(() => {
      expect(resolutionPuts(fetchMock)).toEqual([{ reference: '16mp' }, { reference: null }]);
    });
  });

  test('Reset clears both modes and turns downsizing back on', async () => {
    const fetchMock = renderResolution([{ ...H3_RESOLUTION, textToImage: '8mp', reference: '16mp', downscale: false }]);
    fireEvent.click(await screen.findByRole('button', { name: 'Reset MiniMax H3 Image to its defaults' }));
    await waitFor(() => {
      expect(resolutionPuts(fetchMock)).toEqual([{ textToImage: null, reference: null, downscale: true }]);
    });
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: 'Downsize MiniMax H3 Image to 2K' }).getAttribute('aria-checked')).toBe('true');
    });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Reset MiniMax H3 Image to its defaults' })).toBeNull();
    });
    expect(screen.getByRole('button', { name: 'Size for MiniMax H3 Image, currently 16 MP (default)' })).toBeTruthy();
  });

  test('a failed save rolls back and shows an error toast', async () => {
    renderResolution(RESOLUTION_MODELS, 500);
    fireEvent.click(await screen.findByRole('button', { name: /^Size for MiniMax H3 Image/ }));
    fireEvent.click(screen.getByRole('option', { name: '4 MP' }));
    await waitFor(() => {
      expect(useAtelierStore.getState().toasts.some((toast) => toast.tone === 'error')).toBe(true);
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Size for MiniMax H3 Image, currently 16 MP (default)' })).toBeTruthy();
    });
  });

  test('a row without reference pictures hides that control and resets only text to image', async () => {
    const fetchMock = renderResolution(TEXT_ONLY_RESOLUTION_MODELS);
    expect(await screen.findByRole('button', { name: 'Size for Text Only, currently 4 MP' })).toBeTruthy();
    expect(screen.queryByText('Size with reference pictures')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Size with reference pictures/ })).toBeNull();
    // It delivers at render size: no "Downsize to 2K" switch.
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByText(/^Downsize to/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reset Text Only to its defaults' }));
    await waitFor(() => {
      expect(resolutionPuts(fetchMock)).toEqual([{ textToImage: null }]);
    });
  });

  test('the "Downsize to 2K" switch is on by default and turning it off saves only it', async () => {
    const fetchMock = renderResolution();
    const toggle = await screen.findByRole('switch', { name: 'Downsize MiniMax H3 Image to 2K' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('Downsize to 2K')).toBeTruthy();
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(resolutionPuts(fetchMock)).toEqual([{ downscale: false }]);
    });
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: 'Downsize MiniMax H3 Image to 2K' }).getAttribute('aria-checked')).toBe('false');
    });
    // Off is not the default, so Reset becomes available.
    expect(screen.getByRole('button', { name: 'Reset MiniMax H3 Image to its defaults' })).toBeTruthy();
  });

  test('a failed switch save rolls back and shows an error toast', async () => {
    renderResolution(RESOLUTION_MODELS, 500);
    fireEvent.click(await screen.findByRole('switch', { name: 'Downsize MiniMax H3 Image to 2K' }));
    await waitFor(() => {
      expect(useAtelierStore.getState().toasts.some((toast) => toast.tone === 'error')).toBe(true);
    });
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: 'Downsize MiniMax H3 Image to 2K' }).getAttribute('aria-checked')).toBe('true');
    });
  });

  test('another delivered long edge is labelled in pixels', async () => {
    renderResolution([{ ...H3_RESOLUTION, outputLongEdge: 1536 }]);
    expect(await screen.findByRole('switch', { name: 'Downsize MiniMax H3 Image to 1536 px' })).toBeTruthy();
    expect(screen.getByText('Downsize to 1536 px')).toBeTruthy();
  });
});

describe('ImageModels, one entry per model', () => {
  const steps = { models: [{ modelId: H3_RESOLUTION.modelId, name: H3_RESOLUTION.name, defaultSteps: 20, steps: 24 }], min: 1, max: 100 };
  const sizes = { options: ['4mp', '8mp', '16mp'], models: [{ ...H3_RESOLUTION, textToImage: '8mp' }] };

  function renderBoth(answers: { steps?: () => Response; sizes?: () => Response; keyed?: boolean; key?: () => Response } = {}) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    globalThis.fetch = mock((input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      if (answers.keyed === true && url.endsWith('/api/models')) return Response.json(fixtureModels);
      if (answers.key !== undefined && url.endsWith('/api/keys/google')) return answers.key();
      if (url.includes('/settings/model-steps')) return init?.method === 'PUT' ? Response.json({ ...steps, models: steps.models.map((model) => ({ ...model, steps: null })) }) : answers.steps?.() ?? Response.json(steps);
      if (url.includes('/settings/model-resolution')) return init?.method === 'PUT' ? Response.json({ ...sizes, models: [H3_RESOLUTION] }) : answers.sizes?.() ?? Response.json(sizes);
      return otherAnswer(url);
    }) as unknown as typeof fetch;
    renderedClient = client;
    render(<ImageModels />, { wrapper: wrapper(client) });
    return globalThis.fetch as unknown as ReturnType<typeof mock>;
  }

  test('steps and sizes of a model share one entry, and one Reset clears both', async () => {
    const fetchMock = renderBoth();
    const entry = await screen.findByRole('group', { name: 'MiniMax H3 Image' });
    expect(screen.getAllByRole('group')).toHaveLength(1);
    expect(inputValue(within(entry).getByRole('spinbutton'))).toBe('24');
    expect(within(entry).getByRole('button', { name: 'Size for MiniMax H3 Image, currently 8 MP' })).toBeTruthy();
    fireEvent.click(within(entry).getByRole('button', { name: 'Reset MiniMax H3 Image to its defaults' }));
    await waitFor(() => { expect(putCalls(fetchMock)).toHaveLength(2); });
    expect(putCalls(fetchMock).map(([url, init]) => [String(url).split('/').at(-2), JSON.parse((init as RequestInit).body as string) as unknown])).toEqual([
      ['model-steps', { steps: null }],
      ['model-resolution', { textToImage: null, reference: null, downscale: true }],
    ]);
  });

  test('Reset of a changed size also discards a step edit still in the field', async () => {
    const fetchMock = renderBoth({ steps: () => Response.json({ ...steps, models: steps.models.map((model) => ({ ...model, steps: null })) }) });
    const entry = await screen.findByRole('group', { name: 'MiniMax H3 Image' });
    const field = within(entry).getByRole('spinbutton');
    field.focus();
    fireEvent.change(field, { target: { value: '33' } });
    const reset = within(entry).getByRole('button', { name: 'Reset MiniMax H3 Image to its defaults' });
    expect(fireEvent.mouseDown(reset)).toBe(false);
    fireEvent.click(reset);
    expect(inputValue(field)).toBe('20');
    fireEvent.blur(field);
    await settled();
    expect(putCalls(fetchMock).map(([url]) => String(url).split('/').at(-2))).toEqual(['model-resolution']);
  });

  test('one failed read keeps what the other answered and offers Retry', async () => {
    let broken = true;
    renderBoth({ sizes: () => (broken ? Response.json({ error: 'bad request' }, { status: 400 }) : Response.json(sizes)) });
    const entry = await screen.findByRole('group', { name: 'MiniMax H3 Image' });
    expect(within(entry).getByRole('spinbutton')).toBeTruthy();
    expect(within(entry).queryByText('Size')).toBeNull();
    // A Reset now would clear the steps and silently leave the unread size.
    expect(within(entry).queryByRole('button', { name: /^Reset/ })).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('Some settings couldn’t be loaded.');
    broken = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Size')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('button', { name: 'Reset MiniMax H3 Image to its defaults' })).toBeTruthy();
  });

  test('with nothing answered the error state offers Retry', async () => {
    const bad = () => Response.json({ error: 'bad request' }, { status: 400 });
    renderBoth({ steps: bad, sizes: bad });
    expect(await screen.findByText('Couldn’t load the settings of the local models.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'No settings for this setup' })).toBeNull();
  });

  test('the Google key panel names what it unlocks and opens the key dialog', async () => {
    renderBoth({ keyed: true, key: () => Response.json({ present: false }) });
    const panel = await screen.findByRole('region', { name: 'Google API key' });
    const keyed = fixtureModels.filter((model) => model.pool === 'byok');
    for (const model of keyed) expect(panel.textContent).toContain(model.name);
    fireEvent.click(await within(panel).findByRole('button', { name: 'Add key' }));
    expect(useAtelierStore.getState().byokOpen).toBe(true);
  });

  test('the key stays reachable while the model list is down and the local settings hang', async () => {
    globalThis.fetch = mock((input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.endsWith('/api/models')) return Response.json({ error: 'bad request' }, { status: 400 });
      if (url.endsWith('/api/keys/google')) return Response.json({ present: false });
      return new Promise<Response>(() => undefined);
    }) as unknown as typeof fetch;
    render(<ImageModels />, { wrapper: wrapper(new QueryClient({ defaultOptions: { queries: { retry: false } } })) });
    const panel = await screen.findByRole('region', { name: 'Google API key' });
    expect(panel.textContent).toContain('Unlocks Google’s image models.');
    expect(await within(panel).findByRole('button', { name: 'Add key' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('Loading settings');
  });

  test('a saved and a removed key show at once, even when the status cannot be read again', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    client.setQueryData(byokKeys.status('google'), { present: false });
    globalThis.fetch = mock((_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PUT') return Response.json({ present: true, fingerprint: '9f3c55d0e1a4ab12', updatedAt: 1 });
      if (init?.method === 'DELETE') return new Response(null, { status: 204 });
      return Response.json({ error: 'bad request' }, { status: 400 });
    }) as unknown as typeof fetch;
    const { result } = renderHook(() => ({ save: useSetKey('google'), remove: useDeleteKey('google') }), { wrapper: wrapper(client) });
    render(<GoogleKey models={[]} />, { wrapper: wrapper(client) });
    await act(() => result.current.save.mutateAsync('AIza-example'));
    await waitFor(() => { expect(client.isFetching()).toBe(0); });
    expect(await screen.findByRole('button', { name: 'Change key' })).toBeTruthy();
    await act(() => result.current.remove.mutateAsync());
    await waitFor(() => { expect(client.isFetching()).toBe(0); });
    expect(await screen.findByRole('button', { name: 'Add key' })).toBeTruthy();
  });

  test('a stored key shows its last characters and Change key', async () => {
    renderBoth({ keyed: true, key: () => Response.json({ present: true, fingerprint: '9f3c55d0e1a4ab12', updatedAt: 1 }) });
    const panel = await screen.findByRole('region', { name: 'Google API key' });
    expect(await within(panel).findByRole('button', { name: 'Change key' })).toBeTruthy();
    expect(panel.textContent).toContain('••••ab12');
    expect(panel.textContent).not.toContain('9f3c');
  });

  test('a server that cannot store keys says so and offers no dead button', async () => {
    renderBoth({ keyed: true, key: () => Response.json({ error: 'byok-not-configured' }, { status: 503 }) });
    const panel = await screen.findByRole('region', { name: 'Google API key' });
    await waitFor(() => { expect(panel.textContent).toContain('This server can’t store keys yet'); });
    expect(within(panel).queryByRole('button')).toBeNull();
  });
});

describe('ImageModels with nothing to show', () => {
  test('says so once every setting has settled empty, never a blank tab', async () => {
    renderSteps([], 200, false);
    expect(await screen.findByRole('heading', { name: 'No settings for this setup' })).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('region')).toBeNull();
  });

  test('shows a loading state while the settings are still loading', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    globalThis.fetch = mock(() => new Promise<Response>(() => undefined)) as unknown as typeof fetch;
    render(<ImageModels />, { wrapper: wrapper(client) });
    expect(screen.getByRole('status').textContent).toContain('Loading settings');
    expect(screen.queryByRole('heading', { name: 'No settings for this setup' })).toBeNull();
  });
});
