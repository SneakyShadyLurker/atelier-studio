import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, mock, test } from 'bun:test';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { useState, type PropsWithChildren } from 'react';
import type { AdminProvider, PublicTextModel, TextModelsResponse, TextRoutingResponse } from '@atelier/shared';
import { textAdminKeys } from '../../api/textProviders';
import { textModelKeys } from '../../api/textModels';
import {
  useDeleteModel,
  useSetRoutingDefault,
  useTextProviders,
  useUpdateModel,
} from '../../hooks/useTextProviders';
import { goToTextModels } from '../../lib/settingsNav';
import { APP_VIEW_SETTINGS, APP_VIEW_UNSORTED, settingsView, useAtelierStore, type SettingsSection } from '../../store/atelier';
import Sidebar from '../Sidebar';
import { GLM, KIMI, PROVIDERS, ROUTING } from '../TextModels/fixtures';
import Settings from './index';

interface Call {
  readonly method: string;
  readonly url: string;
  readonly body: unknown;
}

function urlOf(input: RequestInfo | URL): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
}

function newClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}

function wrapper(client: QueryClient) {
  return function TestWrapper({ children }: PropsWithChildren) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

const LISTED: readonly PublicTextModel[] = [
  { id: KIMI.id, displayName: 'Kimi K3', providerName: 'CLIProxyAPI', vision: true, reasoningLevels: ['low', 'high', 'max'], status: 'available' },
];

function textModels(models: readonly PublicTextModel[]): TextModelsResponse {
  return { models, tasks: [], defaults: { byTask: {} }, writers: {}, lockedWriters: [] };
}

type Answer<T> = T | 'pending' | 'error' | 404;

function answer<T>(value: Answer<T>, json: (body: T) => Response): Response | Promise<Response> {
  if (value === 'pending') return new Promise<Response>(() => undefined);
  if (value === 404) return Response.json({ error: 'not found' }, { status: 404 });
  // 400 is not retryable, so a failed read settles without backoff.
  if (value === 'error') return Response.json({ error: 'bad request' }, { status: 400 });
  return json(value);
}

/** Routes fetch by path; records every call. */
function installFetch(options: {
  providers?: Answer<readonly AdminProvider[]>;
  routing?: Answer<TextRoutingResponse>;
  /** The `models` of `GET /api/text-models`; zero listed by default. */
  models?: Answer<readonly PublicTextModel[]>;
} = {}): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = mock((input: RequestInfo | URL, init?: RequestInit) => {
    const url = urlOf(input);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : undefined;
    calls.push({ method, url, body });
    if (url.endsWith('/api/text-providers') && method === 'GET') {
      return answer(options.providers ?? PROVIDERS, (providers) => Response.json({ providers }));
    }
    if (url.includes('/api/text-routing')) return answer(options.routing ?? ROUTING, (routing) => Response.json(routing));
    if (url.includes('/api/text-models')) return answer(options.models ?? [], (models) => Response.json(textModels(models)));
    if (method === 'POST' && url.endsWith('/test')) return Response.json({ checks: [], proposed: {}, advertised: {}, wireNotes: [] });
    if (method === 'DELETE') return Response.json({ ok: true });
    if (method === 'PATCH') return Response.json({});
    return Response.json({});
  }) as unknown as typeof fetch;
  return calls;
}

/** Settings as App hosts it: the section comes from outside and follows a press. */
function Host({ initial, onBack }: { readonly initial: SettingsSection; readonly onBack: () => void }) {
  const [section, setSection] = useState(initial);
  return <Settings section={section} onSelectSection={setSection} onBack={onBack} themeMode="system" onThemeMode={() => undefined} />;
}

/** The inventory tests open Providers; the others name their section. */
function renderView(options: Parameters<typeof installFetch>[0] & { section?: SettingsSection } = {}) {
  const { section = 'providers', ...fetchOptions } = options;
  const calls = installFetch(fetchOptions);
  const client = newClient();
  const onBack = mock(() => undefined);
  const view = render(<Host initial={section} onBack={onBack} />, { wrapper: wrapper(client) });
  return { ...view, calls, client, onBack };
}

const sectionButton = (name: string) => screen.getByRole('button', { name });
const isCurrent = (name: string) => sectionButton(name).getAttribute('aria-current') === 'page';

afterEach(() => {
  cleanup();
  mock.restore();
  useAtelierStore.setState({ toasts: [], view: APP_VIEW_UNSORTED, settingsSection: 'image-models' });
});

describe('text admin gating', () => {
  test('a 404 from the admin route reads as gated, not as an error', async () => {
    installFetch({ providers: 404 });
    const { result } = renderHook(() => useTextProviders(), { wrapper: wrapper(newClient()) });
    await waitFor(() => { expect(result.current.gated).toBe(true); });
    expect(result.current.enabled).toBe(false);
    expect(result.current.isError).toBe(false);
  });

  test('an admin is enabled', async () => {
    installFetch();
    const { result } = renderHook(() => useTextProviders(), { wrapper: wrapper(newClient()) });
    await waitFor(() => { expect(result.current.enabled).toBe(true); });
  });

});

describe('the rail’s Settings row', () => {
  function renderRail(onSelectView = mock()) {
    installFetch();
    render(
      <Sidebar
        history={{ items: [], nextCursor: null }}
        models={[]}
        activeBatchId={null}
        historyQ=""
        archivedCount={0}
        onSelect={mock()}
        onSelectView={onSelectView}
        onClear={mock()}
      />,
      { wrapper: wrapper(newClient()) },
    );
    return onSelectView;
  }

  test('is there for everyone, last of the labelled rows, with no text-model or key entry beside it', () => {
    const onSelectView = renderRail();
    const button = screen.getByRole('button', { name: 'Settings' });
    expect(button.textContent).toBe('Settings');
    expect(button.closest('footer')).toBeNull();
    expect(button.previousElementSibling).toBe(screen.getByRole('button', { name: 'Archive' }));
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.getAttribute('aria-current')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Text models' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'API keys' })).toBeNull();
    fireEvent.click(button);
    expect(onSelectView).toHaveBeenCalledWith(APP_VIEW_SETTINGS);
  });

  test('returns to the section last shown this session and marks itself current', () => {
    useAtelierStore.getState().setView(settingsView('providers'));
    useAtelierStore.getState().setView(APP_VIEW_UNSORTED);
    const onSelectView = renderRail();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(onSelectView).toHaveBeenCalledWith(settingsView('providers'));
    act(() => { useAtelierStore.getState().setView(settingsView('appearance')); });
    const button = screen.getByRole('button', { name: 'Settings' });
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.getAttribute('aria-current')).toBe('page');
  });
});

describe('Providers', () => {
  test('first run: empty state with one action and the guide link', async () => {
    renderView({ providers: [] });

    expect(await screen.findByRole('heading', { name: 'No text model yet' })).toBeTruthy();
    expect(document.querySelector('[data-grain-art="empty-text-models"]')).not.toBeNull();
    expect(screen.getByText(/Connect a provider such as Ollama, LM Studio, OpenAI, Anthropic or OpenRouter/)).toBeTruthy();
    const guide = screen.getByRole('link', { name: 'Read the guide' });
    expect(guide.getAttribute('href')).toContain('docs/connect-a-text-model.md');
    expect(guide.getAttribute('rel')).toContain('noopener');
    // The empty state's own action is the only Add provider.
    expect(screen.getAllByRole('button', { name: 'Add provider' })).toHaveLength(1);
    expect(screen.queryByRole('region', { name: 'Features' })).toBeNull();
  });

  test('Add provider opens the dialog slot (Task 15 plugs the form in)', async () => {
    renderView({ providers: [] });
    fireEvent.click(await screen.findByRole('button', { name: 'Add provider' }));
    expect(await screen.findByRole('dialog', { name: 'Add a provider' })).toBeTruthy();
  });

  test('with providers, Add provider is the section’s first row, not a header action', async () => {
    const { container } = renderView();
    const add = await screen.findByRole('button', { name: 'Add provider' });
    expect(screen.getAllByRole('button', { name: 'Add provider' })).toHaveLength(1);
    expect(container.querySelector('[data-zone="head"]')?.contains(add)).toBe(false);
    const cli = screen.getByRole('region', { name: 'CLIProxyAPI' });
    expect(add.compareDocumentPosition(cli) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(add);
    expect(await screen.findByRole('dialog', { name: 'Add a provider' })).toBeTruthy();
  });

  test('uses the managed-view header and fixed zones', async () => {
    const { container, onBack } = renderView();
    await screen.findByRole('region', { name: 'CLIProxyAPI' });
    const heading = screen.getByRole('heading', { level: 2, name: 'Settings' });
    expect(container.querySelector('[data-zone="head"]')?.contains(heading)).toBe(true);
    const body = container.querySelector('[data-zone="body"]');
    expect(body?.textContent).toContain('Kimi K3');
    fireEvent.click(screen.getByRole('button', { name: 'Back to Unsorted' }));
    expect(onBack).toHaveBeenCalled();
  });

  test('provider sections show protocol, base URL, auth summary and warnings in plain words', async () => {
    renderView();
    const cli = await screen.findByRole('region', { name: 'CLIProxyAPI' });
    expect(within(cli).getByText('OpenAI-compatible')).toBeTruthy();
    expect(within(cli).getByText('http://127.0.0.1:8317/v1')).toBeTruthy();
    expect(cli.textContent).toContain('key from CLIPROXY_TOKEN');

    const ollama = screen.getByRole('region', { name: 'Ollama on this Mac' });
    expect(within(ollama).getByText('no key')).toBeTruthy();

    const openai = screen.getByRole('region', { name: 'OpenAI' });
    expect(openai.textContent).toContain('key ••••ab12');
    expect(openai.textContent).toContain('BYOK_ENCRYPTION_KEY');
    expect(within(openai).getByText('No models yet.')).toBeTruthy();
  });

  test('model rows: name, upstream id, capability icons, status dot and word', async () => {
    renderView();
    const kimi = await screen.findByRole('listitem', { name: 'Kimi K3' });
    expect(within(kimi).getByText('kimi-latest')).toBeTruthy();
    for (const label of ['Image input', 'JSON output', 'Reasoning: Low, High, Max']) {
      const mark = within(kimi).getByLabelText(label);
      expect(mark.getAttribute('data-tip')).toBe(label);
    }
    expect(within(kimi).getByText('available')).toBeTruthy();
    expect(within(kimi).getByText('available').parentElement?.getAttribute('data-tip')).toBe('Listed by provider. Test to confirm capabilities.');
    expect(within(kimi).queryByRole('button', { name: /Check again/ })).toBeNull();

    const glm = screen.getByRole('listitem', { name: 'GLM 5.3' });
    expect(within(glm).queryByLabelText('Image input')).toBeNull();
    expect(within(glm).getByText('offline')).toBeTruthy();

    const scout = screen.getByRole('listitem', { name: 'Llama 4 Scout' });
    expect(within(scout).getByText('unknown')).toBeTruthy();
    expect(within(scout).queryByLabelText('JSON output')).toBeNull();
  });

  test('"Check again" is one provider action, shown while a model is not available', async () => {
    const { calls } = renderView();
    const cli = await screen.findByRole('region', { name: 'CLIProxyAPI' });
    const glm = within(cli).getByRole('listitem', { name: 'GLM 5.3' });
    expect(within(glm).queryByRole('button', { name: 'Check again' })).toBeNull();
    expect(within(cli).getAllByRole('button', { name: 'Check again' })).toHaveLength(1);
    fireEvent.click(within(cli).getByRole('button', { name: 'Check again' }));
    await waitFor(() => {
      expect(calls.some((call) => call.method === 'POST' && call.url.endsWith('/api/text-providers/p-cli/refresh'))).toBe(true);
    });
    expect(calls.some((call) => call.method === 'PATCH')).toBe(false);
  });

  test('a provider whose models are all available offers no re-check', async () => {
    const [cli] = PROVIDERS;
    if (!cli) throw new Error('fixture missing');
    renderView({ providers: [{ ...cli, models: [KIMI] }] });
    const section = await screen.findByRole('region', { name: 'CLIProxyAPI' });
    expect(within(section).queryByRole('button', { name: 'Check again' })).toBeNull();
    expect(section.textContent).toContain('1 of 1 on');
  });

  test('a model routing depends on carries a tag naming its role', async () => {
    renderView();
    const kimi = await screen.findByRole('listitem', { name: 'Kimi K3' });
    const tag = within(kimi).getByText('Default');
    // The image model's label arrives with the routing query.
    await waitFor(() => {
      expect(tag.getAttribute('data-tip')).toBe(
        'The default model, assigned to AI fill, the prompt writer for GPT Image 2.6 Sunburst, and picked by 3 people',
      );
    });
    expect(tag.textContent).toContain(': The default model');
    expect(within(screen.getByRole('listitem', { name: 'GLM 5.3' })).queryByText(/^(Default|In use)/)).toBeNull();
  });

  test('routing sits in Shared setup, the inventory in Providers', async () => {
    const { container } = renderView({ section: 'shared-setup', models: LISTED });
    const routing = await screen.findByRole('region', { name: 'Features' });
    expect(within(routing).getByText('What each feature writes with for everyone. People can pick their own under Text models.')).toBeTruthy();
    // Not "Image models": that names the section of a person's own settings.
    expect(screen.getByRole('region', { name: 'Prompt writers' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'CLIProxyAPI' })).toBeNull();
    expect(container.querySelector('[data-zone="body"]')?.contains(routing)).toBe(true);

    fireEvent.click(sectionButton('Providers'));
    const provider = await screen.findByRole('region', { name: 'CLIProxyAPI' });
    await waitFor(() => { expect(screen.queryByRole('region', { name: 'Features' })).toBeNull(); });
    expect(container.querySelector('[data-zone="body"]')?.contains(provider)).toBe(true);
  });

  test('a provider with every model offline says so', async () => {
    const [cli] = PROVIDERS;
    if (!cli) throw new Error('fixture missing');
    renderView({ providers: [{ ...cli, models: [GLM] }] });
    const section = await screen.findByRole('region', { name: 'CLIProxyAPI' });
    expect(section.textContent).toContain('Nothing listed at http://127.0.0.1:8317/v1. Check that the server is running.');
  });

  test('the enable switch turns a model off', async () => {
    const { calls } = renderView();
    const kimi = await screen.findByRole('listitem', { name: 'Kimi K3' });
    const toggle = within(kimi).getByRole('switch', { name: 'Use Kimi K3' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(calls.some((call) => call.method === 'PATCH' && call.url.endsWith('/api/text-providers/p-cli/models/m-kimi'))).toBe(true);
    });
    expect(calls.find((call) => call.method === 'PATCH')?.body).toEqual({ enabled: false });
  });

  test('More menu: Edit opens the model, Test opens it and starts the test, Remove confirms with usage', async () => {
    const { calls } = renderView();
    const kimi = await screen.findByRole('listitem', { name: 'Kimi K3' });

    fireEvent.click(within(kimi).getByRole('button', { name: 'More actions for Kimi K3' }));
    const menu = await screen.findByRole('menu', { name: 'Kimi K3 actions' });
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Edit', 'Test', 'Remove']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Edit' }));
    const edit = await screen.findByRole('dialog', { name: 'Edit model' });
    expect(within(edit).getByLabelText<HTMLInputElement>('Display name').value).toBe('Kimi K3');
    fireEvent.click(within(edit).getByRole('button', { name: 'Cancel' }));
    // The exit transition unmounts on a timer, which waitFor can miss.
    await act(() => Bun.sleep(300));
    expect(screen.queryByRole('dialog', { name: 'Edit model' })).toBeNull();
    expect(calls.some((call) => call.url.endsWith('/test'))).toBe(false);

    fireEvent.click(within(kimi).getByRole('button', { name: 'More actions for Kimi K3' }));
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Test' }));
    expect(await screen.findByRole('dialog', { name: 'Edit model' })).toBeTruthy();
    await waitFor(() => {
      expect(calls.some((call) => call.method === 'POST' && call.url.endsWith('/api/text-providers/p-cli/models/m-kimi/test'))).toBe(true);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await act(() => Bun.sleep(300));

    fireEvent.click(within(kimi).getByRole('button', { name: 'More actions for Kimi K3' }));
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Remove' }));
    const confirm = await screen.findByRole('dialog', { name: 'Remove Kimi K3?' });
    expect(confirm.textContent).toContain(
      'It is the default model, assigned to AI fill, the prompt writer for GPT Image 2.6 Sunburst, and picked by 3 people. Those will fall back to the next model in line.',
    );
    fireEvent.click(within(confirm).getByRole('button', { name: 'Remove model' }));
    await waitFor(() => {
      expect(calls.some((call) => call.method === 'DELETE' && call.url.endsWith('/api/text-providers/p-cli/models/m-kimi'))).toBe(true);
    });
  });

  test('Add models opens the picker for that provider', async () => {
    renderView();
    const ollama = await screen.findByRole('region', { name: 'Ollama on this Mac' });
    fireEvent.click(within(ollama).getByRole('button', { name: 'Add models' }));
    expect(await screen.findByRole('dialog', { name: 'Add models from Ollama on this Mac' })).toBeTruthy();
  });

  test('an untested model says so quietly and offers the test', async () => {
    const { calls } = renderView();
    const glm = await screen.findByRole('listitem', { name: 'GLM 5.3' });
    const untested = within(glm).getByRole('button', { name: 'Untested: test to confirm capabilities' });
    expect(untested.getAttribute('data-tip')).toBe('Test to confirm capabilities');
    expect(within(screen.getByRole('listitem', { name: 'Kimi K3' })).queryByText('Untested')).toBeNull();
    fireEvent.click(untested);
    await waitFor(() => {
      expect(calls.some((call) => call.method === 'POST' && call.url.endsWith('/api/text-providers/p-cli/models/m-glm/test'))).toBe(true);
    });
  });

  test.each([null, 1_790_000_000_000])('test tags follow verifiedAt precedence (%s)', async (verifiedAt) => {
    const provider = PROVIDERS[0];
    if (!provider) throw new Error('fixture missing');
    const model = {
      ...KIMI, enabled: false, verifiedAt,
      lastTest: { checks: [{ id: 'plain' as const, status: 'fail' as const, message: 'The model did not reply.' }], proposed: {}, advertised: {}, wireNotes: [] },
    };
    const { calls } = renderView({ providers: [{ ...provider, models: [model] }] });
    const row = await screen.findByRole('listitem', { name: 'Kimi K3' });
    const nameLine = within(row).getByText('Kimi K3').parentElement;
    expect(nameLine?.children[1]?.textContent).toBe('Off');
    expect(nameLine?.children[2]?.textContent).toStartWith('Default');
    expect(within(row).queryByText('Untested')).toBeNull();
    const failed = within(row).queryByRole('button', { name: 'Test failed: test again' });
    if (verifiedAt !== null) {
      expect(failed).toBeNull();
      return;
    }
    if (!failed) throw new Error('missing failed test tag');
    expect(nameLine?.children[3]).toBe(failed);
    expect(failed.getAttribute('data-tone')).toBe('danger');
    expect(failed.getAttribute('data-tip')).toBe('Run the capability test again');
    fireEvent.click(failed);
    expect(await screen.findByRole('dialog', { name: 'Edit model' })).toBeTruthy();
    await waitFor(() => {
      expect(calls.some((call) => call.method === 'POST' && call.url.endsWith('/api/text-providers/p-cli/models/m-kimi/test'))).toBe(true);
    });
  });

  test('a disabled provider retains model state and live model controls', async () => {
    const provider = PROVIDERS[0];
    if (!provider) throw new Error('fixture missing');
    const { calls } = renderView({ providers: [{ ...provider, enabled: false }] });
    const section = await screen.findByRole('region', { name: 'CLIProxyAPI' });
    expect(section.getAttribute('data-enabled')).toBe('false');
    const row = within(section).getByRole('listitem', { name: 'Kimi K3' });
    expect(row.getAttribute('data-enabled')).toBe('true');
    expect(within(row).queryByText('Off')).toBeNull();
    expect(within(row).getByText('available').parentElement?.getAttribute('data-status')).toBe('available');
    expect(within(section).getByText('offline').parentElement?.getAttribute('data-status')).toBe('offline');
    const toggle = within(row).getByRole('switch', { name: 'Use Kimi K3' });
    expect(toggle.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(toggle);
    await waitFor(() => { expect(calls.some((call) => call.method === 'PATCH' && call.url.endsWith('/models/m-kimi'))).toBe(true); });
  });

  test('removing an unused model says nothing depends on it', async () => {
    renderView();
    const glm = await screen.findByRole('listitem', { name: 'GLM 5.3' });
    fireEvent.click(within(glm).getByRole('button', { name: 'More actions for GLM 5.3' }));
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Remove' }));
    const confirm = await screen.findByRole('dialog', { name: 'Remove GLM 5.3?' });
    expect(confirm.textContent).toContain('Nothing uses it right now.');
  });
});

describe('admin writes refresh the admin view and the user picker', () => {
  function setup() {
    installFetch();
    const client = newClient();
    client.setQueryData(textAdminKeys.providers(), { providers: PROVIDERS });
    client.setQueryData(textAdminKeys.routing(), ROUTING);
    client.setQueryData(textModelKeys.all(), { models: [], tasks: [], defaults: { byTask: {} }, writers: {} });
    return client;
  }

  async function expectBothInvalidated(client: QueryClient) {
    await waitFor(() => {
      expect(client.getQueryState(textModelKeys.all())?.isInvalidated).toBe(true);
    });
    expect(client.getQueryState(textAdminKeys.providers())?.isInvalidated).toBe(true);
    expect(client.getQueryState(textAdminKeys.routing())?.isInvalidated).toBe(true);
  }

  test('rename', async () => {
    const client = setup();
    const { result } = renderHook(() => useUpdateModel(), { wrapper: wrapper(client) });
    await act(() => result.current.mutateAsync({ providerId: 'p-cli', modelId: KIMI.id, patch: { displayName: 'Kimi' } }));
    await expectBothInvalidated(client);
  });

  test('disable', async () => {
    const client = setup();
    const { result } = renderHook(() => useUpdateModel(), { wrapper: wrapper(client) });
    await act(() => result.current.mutateAsync({ providerId: 'p-cli', modelId: KIMI.id, patch: { enabled: false } }));
    await expectBothInvalidated(client);
  });

  test('delete', async () => {
    const client = setup();
    const { result } = renderHook(() => useDeleteModel(), { wrapper: wrapper(client) });
    await act(() => result.current.mutateAsync({ providerId: 'p-cli', modelId: KIMI.id }));
    await expectBothInvalidated(client);
  });

  test('reroute', async () => {
    const client = setup();
    const { result } = renderHook(() => useSetRoutingDefault(), { wrapper: wrapper(client) });
    await act(() => result.current.mutateAsync({ scope: 'ai-fill', body: { modelId: GLM.id } }));
    await expectBothInvalidated(client);
  });
});

describe('Settings sections', () => {
  test('an admin sees their own sections, then the ones that change text models for everyone', async () => {
    renderView({ section: 'image-models', models: LISTED });
    await screen.findByRole('button', { name: 'Providers' });
    const list = screen.getByRole('navigation', { name: 'Settings sections' });
    const own = within(list).getByRole('group', { name: 'For you' });
    expect(within(own).getAllByRole('button').map((row) => row.textContent)).toEqual(['Image models', 'Text models', 'Appearance']);
    const everyone = within(list).getByRole('group', { name: 'Text models for everyone' });
    expect(within(everyone).getAllByRole('button').map((row) => row.textContent)).toEqual(['Shared setup', 'Providers']);
    expect(isCurrent('Image models')).toBe(true);
    expect(list.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  });

  test('a press switches the section, keeps focus on its row and starts the column at the top', async () => {
    const { container } = renderView({ section: 'text-models', models: LISTED });
    expect(await screen.findByRole('region', { name: 'Your picks' })).toBeTruthy();
    const body = container.querySelector('[data-zone="body"]');
    const appearance = sectionButton('Appearance');
    appearance.focus();
    fireEvent.click(appearance);
    expect(await screen.findByRole('radiogroup', { name: 'Theme' })).toBeTruthy();
    expect(isCurrent('Appearance')).toBe(true);
    expect(isCurrent('Text models')).toBe(false);
    expect(document.activeElement === sectionButton('Appearance')).toBe(true);
    expect(container.querySelector('[data-zone="body"]') === body).toBe(false);
    await waitFor(() => { expect(screen.queryByRole('region', { name: 'Your picks' })).toBeNull(); });
  });

  test('"Set up text models" opens Providers with focus on the heading', async () => {
    goToTextModels();
    expect(useAtelierStore.getState().view).toEqual(settingsView('providers'));
    renderView({ models: LISTED });
    await screen.findByRole('region', { name: 'CLIProxyAPI' });
    expect(isCurrent('Providers')).toBe(true);
    const heading = screen.getByRole('heading', { level: 2, name: 'Settings' });
    await waitFor(() => { expect(document.activeElement === heading).toBe(true); });
  });

  test('someone who is not a text admin sees only their own sections, unnamed, and no admin reads', async () => {
    const { calls } = renderView({ section: 'text-models', providers: 404, models: LISTED });
    expect(await screen.findByRole('region', { name: 'Your picks' })).toBeTruthy();
    const list = screen.getByRole('navigation', { name: 'Settings sections' });
    expect(within(list).getAllByRole('button').map((row) => row.textContent)).toEqual(['Image models', 'Text models', 'Appearance']);
    expect(within(list).queryByText('For you')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add provider' })).toBeNull();
    expect(calls.some((call) => call.url.includes('/api/text-routing'))).toBe(false);
  });

  test('a pending admin probe holds back only the sections for everyone', async () => {
    renderView({ section: 'text-models', providers: 'pending', models: LISTED });
    expect(await screen.findByRole('region', { name: 'Your picks' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Providers' })).toBeNull();
    cleanup();

    renderView({ section: 'text-models', providers: 'pending', models: [] });
    expect(await screen.findByText('Loading settings')).toBeTruthy();
    expect(screen.queryByText('Ask your admin to connect a text model.')).toBeNull();
    cleanup();

    renderView({ section: 'providers', providers: 'pending', models: LISTED });
    expect(await screen.findByText('Loading settings')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Providers' })).toBeNull();
  });

  test('a failed admin probe (not a 404) shows the error with Retry in the section it blocks', async () => {
    renderView({ section: 'shared-setup', providers: 'error', models: LISTED });
    expect(await screen.findByText('Couldn’t load the text models.')).toBeTruthy();
    expect(isCurrent('Shared setup')).toBe(true);
    installFetch({ models: LISTED });
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }));
    expect(await screen.findByRole('region', { name: 'Features' })).toBeTruthy();
    cleanup();

    renderView({ section: 'text-models', providers: 'error', models: LISTED });
    expect(await screen.findByRole('region', { name: 'Your picks' })).toBeTruthy();
    expect(screen.queryByText('Couldn’t load the text models.')).toBeNull();
    // Their own sections work; the missing ones are explained and can be asked for again.
    expect((await screen.findByRole('status')).textContent).toContain('Couldn’t check whether you have admin settings.');
    installFetch({ models: LISTED });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: 'Providers' })).toBeTruthy();
    expect(screen.queryByText(/Couldn’t check whether/)).toBeNull();
    cleanup();

    // Without a model, nobody is told to ask an admin before that is known.
    renderView({ section: 'text-models', providers: 'error', models: [] });
    expect(await screen.findByText('Couldn’t load the text models.')).toBeTruthy();
    expect(screen.queryByText('Ask your admin to connect a text model.')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
  });

  test('zero listed models: someone who is not an admin reads whom to ask', async () => {
    renderView({ section: 'text-models', providers: 404, models: [] });
    expect(await screen.findByRole('heading', { name: 'No text model yet' })).toBeTruthy();
    expect(screen.getByText('Ask your admin to connect a text model.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Go to Providers' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Text model for / })).toBeNull();
  });

  for (const section of ['shared-setup', 'text-models'] as const) {
    test(`zero listed models: an admin on ${section} is pointed to Providers`, async () => {
      renderView({ section, models: [] });
      expect(await screen.findByRole('heading', { name: 'No text model yet' })).toBeTruthy();
      expect(await screen.findByText('Add a provider and its models under Providers.')).toBeTruthy();
      expect(screen.queryByRole('region', { name: 'Features' })).toBeNull();
      expect(screen.queryByRole('region', { name: 'Your picks' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Go to Providers' }));
      expect(isCurrent('Providers')).toBe(true);
      expect(await screen.findByRole('region', { name: 'CLIProxyAPI' })).toBeTruthy();
    });
  }

  test('a failed routing read stays inside Shared setup; Providers stays usable', async () => {
    renderView({ section: 'shared-setup', routing: 'error', models: LISTED });
    expect(await screen.findByText('Couldn’t load the routing settings.')).toBeTruthy();
    fireEvent.click(sectionButton('Providers'));
    const kimi = await screen.findByRole('listitem', { name: 'Kimi K3' });
    expect(within(kimi).getByRole('switch', { name: 'Use Kimi K3' }).getAttribute('aria-disabled')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add provider' })).toBeTruthy();
  });

  test('a failed providers refetch keeps the sections for everyone', async () => {
    const { client } = renderView({ section: 'text-models', models: LISTED });
    await screen.findByRole('button', { name: 'Providers' });
    installFetch({ providers: 'error', models: LISTED });
    await client.refetchQueries({ queryKey: textAdminKeys.providers() });
    await waitFor(() => { expect(client.getQueryState(textAdminKeys.providers())?.status).toBe('error'); });
    expect(sectionButton('Providers')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Your picks' })).toBeTruthy();
  });
});
