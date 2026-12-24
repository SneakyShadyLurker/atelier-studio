import { archiveFixture } from './archiveFixture';
import { collectionFixture } from './collectionFixture';
import type { AdminProvider, AiFillBatchRequest, AiFillRequest, Batch, Collection, CollectionsResponse, GenerateRequest, LibraryCoverageResponse, LibraryDiagnosisResponse, Model, PromptLibraryResponse, TextDefaultPutRequest, TextModelTaskPutRequest, TextModelsResponse, TextReasoningEffort, TextRoutingResponse } from '@atelier/shared';
import { TEXT_TASKS, TEXT_USER_TASKS } from '@atelier/shared';

// Local SVG stills keep the preview deterministic and completely offline.
function still(primary: string, secondary: string, accent: string, motif: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 960"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${primary}"/><stop offset="1" stop-color="${secondary}"/></linearGradient><filter id="b"><feGaussianBlur stdDeviation="44"/></filter></defs><rect width="960" height="960" fill="url(#g)"/><circle cx="${220 + motif * 105}" cy="290" r="210" fill="${accent}" opacity=".48" filter="url(#b)"/><path d="M0 730 Q220 ${600 - motif * 36} 460 680 T960 580 V960 H0Z" fill="${accent}" opacity=".56"/><path d="M0 810 Q300 ${735 - motif * 24} 590 770 T960 715 V960 H0Z" fill="${secondary}" opacity=".82"/><circle cx="${690 - motif * 85}" cy="${235 + motif * 40}" r="100" fill="#f4ead7" opacity=".72"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const now = Date.now() - 86_400_000;
const stills = [
  still('#364a48', '#a4876c', '#e4bb8a', 0),
  still('#6c514b', '#cfad88', '#e8d4b6', 1),
  still('#313f4e', '#78949b', '#d6ab87', 2),
  still('#565445', '#b7a27c', '#ead09e', 3),
] as const;

export const models: readonly Model[] = [
  { id: 'gpt-image-2.6-sunburst', name: 'GPT Image', backend: 'cloud', pool: 'shared', tag: 'cloud', latency: 'slow', supportedRatios: ['1:1', '4:5', '3:4'], defaultRatio: '1:1', supportsReferenceImages: true, concurrencyCapPerUser: 4, maxCountPerBatch: 4 },
  { id: 'local-test-alpha', name: 'Test Alpha', backend: 'local', pool: 'local', tag: 'comfyui', latency: 'slow', supportedRatios: ['1:1', '4:5', '3:4'], defaultRatio: '3:4', supportsReferenceImages: true, concurrencyCapPerUser: 1, maxCountPerBatch: 1, availability: { ok: true, checkedAt: now } },
];

const videoModel: Model = { id: 'studio-i2v', name: 'Studio Motion', backend: 'local', pool: 'local', tag: 'comfyui', latency: 'slow', supportedRatios: ['16:9'], defaultRatio: '16:9', supportsI2V: true, outputsVideo: true, concurrencyCapPerUser: 1, maxCountPerBatch: 1, availability: { ok: true, checkedAt: now } };

export const collections: readonly Collection[] = [
  { id: 'campaign', name: 'Campaign studies', count: 2, archivedCount: 0, createdAt: now - 200_000 },
  { id: 'moodboards', name: 'Moodboards', count: 1, archivedCount: 0, createdAt: now - 100_000 },
];

export const library: CollectionsResponse = {
  items: collections,
  summary: { totalCount: 4, pinnedCount: 1, unsortedCount: 1, archivedTotalCount: 0, archivedPinnedCount: 0, archivedUnsortedCount: 0 },
};

const prompts = [
  'A quiet coastal observatory at dusk, warm windows against a sea mist',
  'Editorial still life with sculptural glass, linen and soft morning shadow',
  'A solitary traveler beneath an oversized moon, cinematic blue hour',
  'Modernist courtyard garden after the rain, textured stone and olive trees',
];

export const studioCaption = JSON.stringify({
  high_level_description: prompts[2], compositional_deconstruction: { background: 'Sky', elements: [] },
}, null, 2);
export const studioLongPrompt = (prompts.join('. ') + '. ').repeat(25).slice(0, 6000);

export const batches: readonly Batch[] = prompts.map((prompt, index) => ({
  id: `studio-batch-${index + 1}`,
  prompt,
  ratio: index === 1 ? '4:5' : '1:1',
  modelId: index === 3 ? 'local-test-alpha' : 'gpt-image-2.6-sunburst',
  modelLabel: index === 3 ? 'Test Alpha' : 'GPT Image',
  createdAt: now - (3 - index) * 60_000,
  collectionId: index < 2 ? 'campaign' : index === 2 ? 'moodboards' : null,
  pinned: index === 0,
  status: 'done',
  tiles: [0, 1].map((tileIndex) => ({
    id: `studio-tile-${index + 1}-${tileIndex + 1}`,
    status: 'done' as const,
    url: stills[(index + tileIndex) % stills.length] ?? stills[0],
    ext: 'png' as const,
    mime: 'image/png' as const,
    seed: index * 2 + tileIndex,
    completedAt: now - (3 - index) * 60_000,
  })),
}));

export const promptLibrary: PromptLibraryResponse = {
  templates: [
    { id: 'editorial', name: 'Editorial portrait', body: 'An editorial portrait in {{var::lighting}}, with a quiet cinematic mood', sortOrder: 0, createdAt: now, updatedAt: now },
    { id: 'architecture', name: 'Architecture study', body: 'A thoughtful architectural study at blue hour', sortOrder: 1, createdAt: now, updatedAt: now },
  ],
  variableLists: [{
    id: 'lighting', name: 'lighting', sortOrder: 0, createdAt: now, updatedAt: now,
    options: ['soft window light', 'warm dusk light', 'overcast light'].map((value, index) => ({ id: `lighting-${index}`, listId: 'lighting', value, tagIds: [], sortOrder: index, weight: 1 })),
  }],
  dimensions: [{
    id: 'atmosphere', name: 'Atmosphere', description: 'The visual mood of the scene',
    tags: [
      { id: 'quiet', dimensionId: 'atmosphere', label: 'Quiet', sortOrder: 0 },
      { id: 'luminous', dimensionId: 'atmosphere', label: 'Luminous', sortOrder: 1 },
    ],
  }],
};

// One provider with one model, so the Text models view renders a model row
// (and its switch) under `textAdmin=1&textProvider=1`.
const textProvider: AdminProvider = {
  id: 'provider-preview',
  name: 'Preview provider',
  protocol: 'openai-compatible',
  baseUrl: 'https://text.example.invalid/v1',
  preset: null,
  auth: 'none',
  tokenField: 'max_completion_tokens',
  listModels: false,
  maxConcurrency: null,
  idleUnloadSeconds: null,
  enabled: true,
  listedCount: null,
  warnings: [],
  models: [{
    id: 'text-model-preview',
    providerId: 'provider-preview',
    modelId: 'preview-writer',
    displayName: 'Preview writer',
    enabled: false,
    screenRequests: false,
    screenPolicy: 'full',
    sortOrder: 0,
    status: 'available',
    verifiedAt: null,
    lastTest: null,
    usage: { isDefault: false, tasks: [], writers: [], userPicks: 0 },
    vision: false,
    maxImages: null,
    structuredOutput: 'json_object',
    reasoningLevels: [],
    reasoningDefault: null,
    temperature: null,
    topP: null,
    presencePenalty: null,
    thinkingTemperature: null,
    thinkingTopP: null,
    thinkingPresencePenalty: null,
    fixedOutputTokens: null,
    latencyProfile: 'standard',
    promptVariant: 'generic',
  }],
  createdAt: 1,
  updatedAt: 1,
};

// `textModels=1`: two enabled models (Atlas with reasoning levels, Quill with
// a fixed effort), a default with an effort, an assignment, a locked writer
// with an effort and one personal pick, so every Text models tab has rows.
const previewModel = textProvider.models[0];
if (!previewModel) throw new Error('missing preview text model');
const textRoutingProvider: AdminProvider = {
  ...textProvider,
  models: [
    { ...previewModel, id: 'text-model-atlas', modelId: 'atlas', displayName: 'Atlas', enabled: true, reasoningLevels: ['low', 'medium', 'high'] },
    { ...previewModel, id: 'text-model-quill', modelId: 'quill', displayName: 'Quill', enabled: true, sortOrder: 1 },
  ],
};
const textRoutingModels: TextModelsResponse['models'] = textRoutingProvider.models.map((model) => ({
  id: model.id, displayName: model.displayName, providerName: textRoutingProvider.name, vision: model.vision, reasoningLevels: model.reasoningLevels, status: model.status,
}));
const textRoutingWriterImage = 'local-test-alpha';

const libraryDiagnosis: LibraryDiagnosisResponse = {
  templates: promptLibrary.templates.map((template) => ({ templateName: template.name, satisfiable: true })),
  librarySnapshotHash: 'offline-library',
  templatesDigest: 'offline-templates',
};

const libraryCoverage: LibraryCoverageResponse = {
  untaggedByList: [],
  lowCoverageLists: [],
  orphanTags: [],
  missingDimensions: [],
  librarySnapshotHash: 'offline-library',
  templatesDigest: 'offline-templates',
};

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
}

// This replaces fetch before App mounts. It never delegates to the network:
// preview actions cannot reach a provider, mutate data or request live assets.
export function installOfflineResponses(
  motionParams = new URLSearchParams(window.location.search),
  history?: readonly Batch[],
): Map<string, Batch> {
  const fresh = motionParams.get('firstRun') === '1';
  const scopes = fresh ? {
    items: [],
    summary: { ...library.summary, totalCount: 0, pinnedCount: 0, unsortedCount: 0 },
  } : motionParams.get('longCollection') === '1' ? {
    ...library,
    items: collections.map(item => item.id === 'campaign' ? { ...item, name: 'W'.repeat(64) } : item),
  } : library;
  const modelsDelay = Number(motionParams.get('modelsDelay') ?? 0);
  const delayedMedia = motionParams.get('motionMedia') === '1';
  const emptyHistory = fresh || motionParams.get('emptyHistory') === '1';
  let historyDown = motionParams.get('historyDown') === '1';
  if (historyDown) window.addEventListener('studio:history-available', () => { historyDown = false; }, { once: true });
  const historyError = motionParams.get('historyError') === '1';
  // `paged=1` honours `limit` and an offset `cursor`, so older history loads
  // page by page and the last page flips the feed's status row to its end state.
  const paged = motionParams.get('paged') === '1';
  // `pageDelay=<ms>` holds every older page that long, so a spec can settle
  // the scroll before the page lands.
  const pageDelay = Number(motionParams.get('pageDelay') ?? 0);
  const textAdmin = motionParams.get('textAdmin') === '1';
  // Zero configured text models: the state the AI actions' note answers.
  // Without it `/text-models` 404s, which the gate reads as unknown.
  const noTextModels = motionParams.get('noTextModels') === '1';
  const withTextProvider = motionParams.get('textProvider') === '1';
  // `textModels=1` answers a populated text-model setup (see textRoutingProvider)
  // and keeps its routing and personal-pick saves in memory; every PUT body is
  // recorded in window.__studioTextWrites. With `textAdmin=1` the admin probe
  // lists its provider.
  const withTextModels = motionParams.get('textModels') === '1';
  let textListing: TextModelsResponse = {
    models: textRoutingModels,
    tasks: TEXT_USER_TASKS.map((task) => (task === 'storytelling'
      ? { task, pick: 'text-model-quill', pickState: 'active', effectiveModelId: 'text-model-quill' }
      : { task, effectiveModelId: task === 'enhance' ? 'text-model-quill' : 'text-model-atlas' })),
    defaults: { default: 'text-model-atlas', byTask: { enhance: 'text-model-quill' } },
    writers: { [textRoutingWriterImage]: 'text-model-atlas' },
    lockedWriters: [textRoutingWriterImage],
  };
  let textRouting: TextRoutingResponse = {
    defaults: textListing.defaults,
    efforts: { default: 'high', byTask: {} },
    writers: { [textRoutingWriterImage]: { modelId: 'text-model-atlas', mode: 'lock', effort: 'low' } },
    imageModels: models.map(({ id, name }) => ({ id, label: name })),
  };
  // `libraryGated=1` answers the Prompt Library with 404: a person without access.
  const libraryGated = motionParams.get('libraryGated') === '1';
  // `emptyLibrary=1` answers an empty Prompt Library (every tab's empty state).
  const emptyLibrary = motionParams.get('emptyLibrary') === '1';
  // `video=1` adds an image-to-video model (the Composer's mode swap).
  const withVideo = motionParams.get('video') === '1';
  const available = motionParams.has('retired') ? models.filter(model => model.id !== motionParams.get('retired')) : models;
  const deskSettings = motionParams.has('settingsLine');
  const inventory: Model[] = motionParams.has('review')
    ? available.map(model => ({ ...model, ideogramLayout: true })) : [...available];
  if (withVideo) inventory.push(deskSettings ? { ...videoModel, supportedDurations: [124, 243], defaultDuration: 124 } : videoModel);
  if (deskSettings && models[0]) {
    inventory.push(
      { ...models[0], id: 'preview-boxes', name: 'With boxes', mossLayout: true },
      { ...models[0], id: 'preview-layout', name: 'With layout', ideogramLayout: true },
      { ...models[0], id: 'preview-key', name: 'With key', requiresKey: { provider: 'google' } },
      { ...models[0], id: 'preview-offline', name: 'Check connection', availability: { ok: false, checkedAt: now } },
    );
  }
  // `modelsFail=N` fails the first N model inventory requests (the query
  // retries twice, so 3 reaches the Composer's banner) and answers every
  // later one (its Retry).
  let modelsFailures = Number(motionParams.get('modelsFail') ?? 0);
  // `refs=1` gives the newest batch's first tile two reference images (the
  // Lightbox reference strip); `refCount=N` gives it N instead (the largest
  // model reference cap is 10).
  const withRefs = motionParams.get('refs') === '1';
  const refCount = Number(motionParams.get('refCount') ?? 2);
  // `batches=N` prepends N older Unsorted batches so the rail and the canvas
  // overflow (scroll-edge fade and entrance-replay specs).
  const extra = Number(motionParams.get('batches') ?? 0);
  const sourceFeed: readonly Batch[] = extra > 0
    ? [...Array.from({ length: extra }, (_, index): Batch => ({
      id: `studio-extra-${String(index + 1)}`,
      prompt: `Archive study ${String(index + 1)}, overcast harbour light`,
      ratio: '1:1',
      modelId: 'gpt-image-2.6-sunburst',
      modelLabel: 'GPT Image',
      status: 'done',
      collectionId: null,
      pinned: false,
      createdAt: now - 3_600_000 - (extra - index) * 60_000,
      tiles: [0, 1].map((tileIndex) => ({
        id: `studio-extra-tile-${String(index + 1)}-${String(tileIndex + 1)}`,
        status: 'done' as const,
        url: stills[(index + tileIndex) % stills.length] ?? stills[0],
        ext: 'png' as const,
        mime: 'image/png' as const,
        seed: 100 + index * 2 + tileIndex,
        completedAt: now - 3_600_000 - (extra - index) * 60_000,
      })),
    })), ...batches]
    : batches;
  // Four square pictures change size with the feed when the sidebar goes away.
  const filing: readonly Batch[] = motionParams.has('pinnedUnsorted')
    ? sourceFeed.map(batch => batch.pinned ? { ...batch, collectionId: null } : batch)
    : sourceFeed;
  const feedItems: readonly Batch[] = motionParams.get('fourUp') === '1'
    ? filing.map(batch => ({
      ...batch, ratio: '1:1',
      tiles: [...batch.tiles, ...batch.tiles.map(tile => ({ ...tile, id: tile.id + '-extra' }))],
    }))
    : filing;
  const feedWithRefs: readonly Batch[] = withRefs
    ? feedItems.map((batch) => (batch.id !== 'studio-batch-4' ? batch : {
      ...batch,
      tiles: batch.tiles.map((tile, index) => (index === 0 ? { ...tile, refImageIds: Array.from({ length: refCount }, (_, ref) => `studio-ref-${String(ref + 1)}`) } : tile)),
    }))
    : feedItems;
  const desk = motionParams.get('desk');
  const fork = motionParams.get('fork');
  const paper = motionParams.get('paper') === '1';
  // Alternate adjacent batches in the actual Unsorted scope. Three studio
  // rows between the numbered studies and the latest picture are collected.
  const slots = Number(motionParams.get('rollWords') ?? 0);
  const selectedTemplate = motionParams.get('reopen');
  const studioLibrary = slots ? {
    ...promptLibrary,
    templates: promptLibrary.templates.map(template => template.id === 'editorial' ? {
      ...template, body: Array.from({ length: slots }, () => '{{var::lighting}}').join(' and '),
    } : template),
  } : { ...promptLibrary, templates: [...promptLibrary.templates] };
  const feed: readonly Batch[] = selectedTemplate ? feedWithRefs.map(batch => batch.id === 'studio-batch-4' ? {
    ...batch, provenance: { templateId: selectedTemplate, templateName: 'Editorial portrait', rollSeed: 2921, pins: { 'lighting#0': 'lighting-1' } },
  } : batch) : history ?? (fork ? feedWithRefs.map((batch): Batch => {
    if (batch.id !== 'studio-batch-4') return batch;
    if (fork === 'clip') return {
      ...batch, modelId: videoModel.id, modelLabel: videoModel.name, ratio: '16:9',
      i2vSourceUploadId: 'source-studio-pier', motionPrompt: 'Turn to the water',
    };
    if (fork === 'offline') return {
      ...batch, modelId: 'preview-offline', modelLabel: 'Check connection', ratio: '4:5',
    };
    return {
      ...batch, ratio: '4:5', prompt: 'An editorial portrait in soft window light, with a quiet cinematic mood',
      ...(fork === 'composition' ? {
        modelId: 'preview-boxes', modelLabel: 'With boxes', moss: { mode: 'diptych' as const },
      } : {}),
      provenance: { templateName: 'Editorial portrait', templateId: 'editorial', rollSeed: 11, pins: { lighting: 'lighting-0' } },
    };
  }) : paper ? feedWithRefs.map((batch, index) => {
    const tone = batch.id !== 'studio-batch-4' && (extra - index) % 2 === 1 ? '#000000' : '#ffffff';
    const thumbUrl = still(tone, tone, tone, 0);
    return { ...batch, tiles: batch.tiles.map(tile => ({ ...tile, thumbUrl })) };
  }) : desk ? feedWithRefs.map(batch => batch.id === 'studio-batch-4'
    ? { ...batch, prompt: desk === 'caption' ? studioCaption : studioLongPrompt } : batch) : feedWithRefs);
  // `writable=1` keeps tile and batch archive, and Undo's restore, in memory,
  // so the feed's removal and return motion can run against the real App.
  // Each write answers after `writeDelay` ms (default 400), like a network
  // round trip: an instant answer lands its toast and refetch inside the
  // removal's view transition, and React skips a transition that a
  // synchronous store update interrupts while it prepares.
  const writable = motionParams.get('writable') === '1';
  const writeDelay = Number(motionParams.get('writeDelay') ?? 400);
  const archived = new Set<string>();
  // `writable=1` also keeps moves and pins (PATCH /history/:id) in memory.
  const patched = new Map<string, { collectionId?: string | null; pinned?: boolean }>();
  const written = (): Promise<Response> => new Promise((resolve) => {
    window.setTimeout(() => { resolve(new Response(null, { status: 204 })); }, writeDelay);
  });
  // `generate=1` accepts every Generate press after `generateDelay` ms
  // (default 250) and streams one running tile for it that never finishes, so
  // each press enters the feed. The accepted count is window.__studioGenerated.
  // `generateCap=N` accepts only the first N presses and answers every later
  // one with the server's QUEUE_FULL 429, so further presses build a roll queue.
  const generates = motionParams.get('generate') === '1';
  const generateDelay = Number(motionParams.get('generateDelay') ?? 250);
  const generateCap = Number(motionParams.get('generateCap') ?? Number.POSITIVE_INFINITY);
  // Accepted rows exist in history immediately, including while queued or
  // running. `generateFinish=N` finishes them N ms after their batch event,
  // so the loading → done handoff can run against the real App.
  const generateFinish = Number(motionParams.get('generateFinish') ?? 0);
  // Offline text preparation for queue-drain motion regressions. Announce a
  // backend immediately, then resolve the slots after the requested delay.
  const aiFillDelay = Number(motionParams.get('aiFillDelay') ?? 0);
  const generatedRows = new Map<string, Batch>();
  const studioWindow = window as Window & { __studioGenerated?: number; __studioRequests?: GenerateRequest[]; __studioTextWrites?: { path: string; body: unknown }[] };
  studioWindow.__studioGenerated = 0;
  studioWindow.__studioRequests = [];
  const textWrites: { path: string; body: unknown }[] = [];
  studioWindow.__studioTextWrites = textWrites;
  const collectionApi = motionParams.get('editCollections') === '1'
    ? collectionFixture(scopes, feed, Number(motionParams.get('moreCollections') ?? 0), writeDelay)
    : undefined;
  const archiveApi = motionParams.get('archiveDemo') === '1'
    ? archiveFixture(feed, scopes, archived, motionParams.get('archiveWriteError') === '1', motionParams.has('splitDates'))
    : undefined;
  let readingBlocked = motionParams.get('readBlocked');
  if (readingBlocked) window.addEventListener('studio:allow-read', () => { readingBlocked = null; }, { once: true });
  let uploaded = 0;
  const offlineFetch = Object.assign((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.origin);
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    if (method === 'GET' && ((readingBlocked === 'search' && url.pathname === '/api/history' && url.searchParams.has('q'))
      || (readingBlocked === 'archive' && url.pathname === '/api/archive'))) {
      return Promise.resolve(Response.json({ error: 'Could not load pictures' }, { status: 409 }));
    }
    if (motionParams.has('rollWords') && url.pathname === '/api/prompts/templates/draft' && method === 'POST') {
      const { existingBody } = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { existingBody: string };
      const start = existingBody.indexOf('glass');
      if (start < 0) return Promise.resolve(json({ error: 'Expected the current draft' }, 400));
      const answer = {
        kind: 'changes', baseLength: existingBody.length, warnings: [], unplaced: [],
        summary: 'Substitute one material.',
        changes: [{ id: 0, start, end: start + 5, replace: 'silk', why: 'Use a softer material.' }],
      };
      return Promise.resolve(new Response('event: done\ndata: ' + JSON.stringify(answer) + '\n\n', {
        headers: { 'Content-Type': 'text/event-stream' },
      }));
    }
    if (motionParams.has('rollWords') && url.pathname === '/api/prompts/templates' && method === 'POST') {
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { name: string; body: string };
      const created = { ...body, id: 'template-' + String(studioLibrary.templates.length),
        createdAt: now, updatedAt: now, sortOrder: studioLibrary.templates.length };
      studioLibrary.templates.push(created);
      return Promise.resolve(json(created));
    }
    if (motionParams.has('rollWords') && url.pathname.startsWith('/api/prompts/templates/') && method === 'DELETE') {
      const id = url.pathname.split('/').pop();
      if (!studioLibrary.templates.some(template => template.id === id)) return Promise.resolve(json({}, 404));
      studioLibrary.templates = studioLibrary.templates.filter(template => template.id !== id);
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (motionParams.has('rollWords') && url.pathname.startsWith('/api/prompts/templates/') && method === 'PATCH') {
      const id = url.pathname.split('/').at(-1);
      const old = studioLibrary.templates.find(item => item.id === id);
      if (!old) return Promise.resolve(json({ error: 'Missing template' }, 404));
      const saved = { ...old, ...JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { name: string; body: string } };
      const commit = () => {
        studioLibrary.templates = studioLibrary.templates.map(item => item.id === id ? saved : item);
        return json(saved);
      };
      if (motionParams.has('holdTemplateSave')) {
        document.documentElement.setAttribute('data-save-held', '');
        return new Promise(resolve => {
          window.addEventListener('studio:allow-save', () => {
            document.documentElement.removeAttribute('data-save-held');
            resolve(commit());
          }, { once: true });
        });
      }
      return Promise.resolve(commit());
    }
    const archivedResponse = archiveApi?.(url, method);
    if (archivedResponse) return Promise.resolve(archivedResponse);
    if (method === 'GET' && /^\/api\/uploads\/(?:studio-ref-\d+|desk-upload-\d+|source-studio-[^/]+)\/thumb$/.test(url.pathname)) {
      if (url.pathname === '/api/uploads/' + String(motionParams.get('missingRef')) + '/thumb') {
        return Promise.resolve(json({ error: 'Reference not found' }, 404));
      }
      return Promise.resolve(new Response(decodeURIComponent(stills[0].split(',')[1] ?? ''), {
        headers: { 'Content-Type': 'image/svg+xml' },
      }));
    }
    if (motionParams.get('handoffs') === '1') {
      if (method === 'POST' && url.pathname === '/api/uploads') {
        const upload = { id: 'desk-upload-' + String(++uploaded), mime: 'image/png', ext: 'png',
          sizeBytes: 1200, width: 1024, height: 1024, createdAt: now };
        return new Promise(resolve => { window.setTimeout(() => { resolve(json(upload)); }, writeDelay); });
      }
      if (method === 'DELETE' && url.pathname.startsWith('/api/uploads/desk-upload-')) {
        return Promise.resolve(new Response(null, { status: 204 }));
      }
    }
    if (deskSettings && method === 'POST' && url.pathname === '/api/models/preview-offline/probe') {
      return Promise.resolve(json(inventory.map(model => model.id === 'preview-offline'
        ? { ...model, availability: { ok: true, checkedAt: Date.now() + 1 } } : model)));
    }
    const collectionResponse = collectionApi?.(url, method, init);
    if (collectionResponse) return collectionResponse;
    if (aiFillDelay > 0 && method === 'POST' && (url.pathname === '/api/prompts/ai-fill' || url.pathname === '/api/prompts/ai-fill/batch')) {
      const request = JSON.parse(typeof init?.body === 'string' ? init.body : '') as AiFillRequest | AiFillBatchRequest;
      const fill = (item: Pick<AiFillRequest, 'staticSegments' | 'instructions'>) => ({
        prompt: item.staticSegments.join('warm dusk light'),
        fills: item.instructions.map(() => 'warm dusk light'),
      });
      const result = 'items' in request ? { items: request.items.map((item) => ({ ok: true, ...fill(item) })) } : fill(request);
      const encoder = new TextEncoder();
      const signal = init?.signal ?? undefined;
      if (signal?.aborted) return Promise.reject(signal.reason as Error);
      return Promise.resolve(new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(`event: backend\ndata: ${JSON.stringify({ modelId: 'studio-writer', label: 'Studio writer' })}\n\n`));
          const timer = window.setTimeout(() => {
            controller.enqueue(encoder.encode(`event: result\ndata: ${JSON.stringify(result)}\n\n`));
            controller.close();
          }, aiFillDelay);
          // A Stop aborts the request: no result may follow it.
          signal?.addEventListener('abort', () => {
            window.clearTimeout(timer);
            controller.error(signal.reason);
          }, { once: true });
        },
      }), { headers: { 'Content-Type': 'text/event-stream' } }));
    }
    if (generates && method === 'POST' && url.pathname === '/api/generate') {
      if ((studioWindow.__studioGenerated ?? 0) >= generateCap) {
        return Promise.resolve(json({ error: 'queue full', code: 'QUEUE_FULL', retry_after_seconds: 5 }, 429));
      }
      studioWindow.__studioGenerated = (studioWindow.__studioGenerated ?? 0) + 1;
      const batchId = `studio-generated-${String(studioWindow.__studioGenerated)}`;
      const request = JSON.parse(typeof init?.body === 'string' ? init.body : '') as GenerateRequest;
      studioWindow.__studioRequests?.push(request);
      const olderServer = motionParams.get('legacyDestination') === '1';
      const deleted = studioWindow.__studioGenerated > Number(motionParams.get('destinationGoneAfter') ?? Infinity);
      const collectionId = !olderServer && !deleted && scopes.items.some(item => item.id === request.collectionId)
        ? request.collectionId ?? null : null;
      generatedRows.set(batchId, {
        id: batchId, prompt: request.prompt, ratio: request.ratio, modelId: request.modelId,
        modelLabel: models.find((model) => model.id === request.modelId)?.name ?? request.modelId,
        createdAt: Date.now(), collectionId, pinned: false, status: 'queued',
        tiles: [{ id: `${batchId}-tile`, status: 'loading', seed: request.seed ?? 1 }],
      });
      return new Promise((resolve) => {
        window.setTimeout(() => { resolve(json(olderServer ? { batchId } : { batchId, collectionId }, 201)); }, generateDelay);
      });
    }
    const generatedEvents = generates ? /^\/api\/batches\/(studio-generated-\d+)\/events$/.exec(url.pathname) : null;
    if (generatedEvents?.[1]) {
      const batchId = generatedEvents[1];
      const accepted = generatedRows.get(batchId);
      if (!accepted) return Promise.resolve(json({ error: 'not found' }, 404));
      const running: Batch = { ...accepted, status: 'running' };
      generatedRows.set(batchId, running);
      const { createdAt } = running;
      const tileId = `${batchId}-tile`;
      const seed = running.tiles[0]?.seed ?? 1;
      const frame = `event: batch\ndata: ${JSON.stringify({ batchId, createdAt, status: 'running', tiles: [{ tileId, tileIndex: 0, seed }] })}\n\n`;
      const encoder = new TextEncoder();
      return Promise.resolve(new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(frame));
          if (generateFinish <= 0) return;
          window.setTimeout(() => {
            const completedAt = Date.now();
            const url = stills[0];
            const failed = batchId === 'studio-generated-1' && motionParams.get('failFirstGeneration') === '1';
            const result = failed
              ? { status: 'failed', error: 'timed out', completedAt } as const
              : { status: 'done', url, ext: 'png', mime: 'image/png', completedAt } as const;
            generatedRows.set(batchId, {
              ...running, status: 'done',
              tiles: [{ id: tileId, seed, ...result }],
            });
            controller.enqueue(encoder.encode(`event: tile\ndata: ${JSON.stringify({ tileId, tileIndex: 0, ...result })}\n\n`));
            controller.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify({ batchId })}\n\n`));
            controller.close();
          }, generateFinish);
        },
      }), { headers: { 'Content-Type': 'text/event-stream' } }));
    }
    if ((generates || motionParams.get('modalMotion') === '1') && method === 'POST' && url.pathname === '/api/history/refresh') {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) as { batchIds?: string[] } : {};
      const wanted = body.batchIds ?? [];
      const items = wanted.flatMap((id) => { const row = generatedRows.get(id); return row ? [row] : []; });
      return Promise.resolve(json({ items, missingBatchIds: wanted.filter((id) => !generatedRows.has(id) && !feed.some((batch) => batch.id === id)) }));
    }
    if (method === 'POST' && url.pathname === '/api/prompts/library-diagnosis') return Promise.resolve(json(libraryDiagnosis));
    if (method === 'POST' && url.pathname === '/api/prompts/library-coverage') return Promise.resolve(json(libraryCoverage));
    if (motionParams.get('handoffs') === '1') {
      if (method === 'GET' && url.pathname === '/api/ephemera') {
        return Promise.resolve(json({ origin: location.origin, timeoutMs: 30000 }));
      }
      if (method === 'GET' && url.pathname.startsWith('/api/img/studio-tile-')) {
        const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4////fwAJ+wP+qf7hNQAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
        return Promise.resolve(new Response(bytes, { headers: { 'Content-Type': 'image/png' } }));
      }
      const frame = /^\/api\/tiles\/([^/]+)\/handoff-frame$/.exec(url.pathname);
      if (method === 'POST' && frame?.[1]) return Promise.resolve(json({ uploadId: 'source-studio-' + frame[1] }));
      const source = /^\/api\/tiles\/([^/]+)\/source-upload$/.exec(url.pathname);
      if (method === 'POST' && source?.[1]) {
        const upload = { id: 'source-' + source[1], mime: 'image/png', ext: 'png', sizeBytes: 1200, width: 1024, height: 1024, createdAt: now };
        return new Promise(resolve => { window.setTimeout(() => { resolve(json(upload)); }, writeDelay); });
      }
    }
    if (writable) {
      const tileRoute = /^\/api\/history\/([^/]+)\/([^/]+)$/.exec(url.pathname);
      const batchRoute = /^\/api\/history\/([^/]+)$/.exec(url.pathname);
      const restoreRoute = /^\/api\/archive\/([^/]+)\/restore$/.exec(url.pathname);
      if (method === 'DELETE' && tileRoute?.[2]) {
        archived.add(tileRoute[2]);
        return written();
      }
      if (method === 'PATCH' && batchRoute?.[1]) {
        const id = batchRoute[1];
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) as { collectionId?: string | null; pinned?: boolean } : {};
        const row = [...feed, ...generatedRows.values()].find((batch) => batch.id === id);
        if (!row) return Promise.resolve(json({ error: 'not found' }, 404));
        const next = { ...patched.get(id), ...body };
        patched.set(id, next);
        return new Promise((resolve) => {
          window.setTimeout(() => { resolve(json({ ...row, ...next })); }, writeDelay);
        });
      }
      if (method === 'DELETE' && batchRoute?.[1]) {
        for (const tile of (generatedRows.get(batchRoute[1]) ?? feed.find((batch) => batch.id === batchRoute[1]))?.tiles ?? []) archived.add(tile.id);
        return written();
      }
      if (method === 'POST' && restoreRoute?.[1]) {
        archived.delete(restoreRoute[1]);
        return written();
      }
    }
    if (withTextModels && method === 'PUT') {
      const defaultRoute = /^\/api\/text-routing\/defaults\/([^/]+)$/.exec(url.pathname);
      const taskRoute = /^\/api\/text-models\/tasks\/([^/]+)$/.exec(url.pathname);
      const scope = defaultRoute?.[1];
      const task = TEXT_USER_TASKS.find((candidate) => candidate === taskRoute?.[1]);
      if (textAdmin && scope !== undefined) {
        const body = JSON.parse(typeof init?.body === 'string' ? init.body : '') as TextDefaultPutRequest;
        textWrites.push({ path: url.pathname, body });
        const effort = (stored: TextReasoningEffort | undefined) => (body.modelId === null || body.effort === null ? undefined : body.effort ?? stored);
        const { default: storedDefault, ...defaultRest } = textRouting.defaults;
        const { default: storedEffort, ...effortRest } = textRouting.efforts;
        if (scope === 'default') {
          const nextEffort = effort(storedEffort);
          textRouting = {
            ...textRouting,
            defaults: body.modelId === null ? defaultRest : { ...defaultRest, default: body.modelId },
            efforts: nextEffort === undefined ? effortRest : { ...effortRest, default: nextEffort },
          };
        } else {
          const key = TEXT_TASKS.find((candidate) => candidate === scope);
          if (key === undefined) return Promise.resolve(json({ error: 'unknown task' }, 404));
          const nextEffort = effort(textRouting.efforts.byTask[key]);
          // Rebuilt without the task's entries, then set again when kept.
          const byTask = Object.fromEntries(Object.entries(textRouting.defaults.byTask).filter(([id]) => id !== key));
          const efforts = Object.fromEntries(Object.entries(textRouting.efforts.byTask).filter(([id]) => id !== key));
          textRouting = {
            ...textRouting,
            defaults: { ...(storedDefault === undefined ? {} : { default: storedDefault }), byTask: body.modelId === null ? byTask : { ...byTask, [key]: body.modelId } },
            efforts: { ...textRouting.efforts, byTask: nextEffort === undefined ? efforts : { ...efforts, [key]: nextEffort } },
          };
        }
        textListing = { ...textListing, defaults: textRouting.defaults };
        return Promise.resolve(json(textRouting));
      }
      if (task !== undefined) {
        const body = JSON.parse(typeof init?.body === 'string' ? init.body : '') as TextModelTaskPutRequest;
        textWrites.push({ path: url.pathname, body });
        const fallback = textListing.defaults.byTask[task] ?? textListing.defaults.default;
        textListing = {
          ...textListing,
          tasks: textListing.tasks.map((row) => {
            if (row.task !== task) return row;
            if (body.modelId === null) return fallback === undefined ? { task } : { task, effectiveModelId: fallback };
            const effort = body.effort === null ? undefined : body.effort ?? row.effort;
            return { task, pick: body.modelId, pickState: 'active', effectiveModelId: body.modelId, ...(effort === undefined ? {} : { effort }) };
          }),
        };
        return Promise.resolve(json(textListing));
      }
    }
    if (method !== 'GET') return Promise.resolve(json({ error: 'Preview is read only' }, 405));
    if (url.pathname === '/api/session') return Promise.resolve(json({ cacheScope: '00000000-0000-4000-8000-000000000001' }));
    if (textAdmin && url.pathname === '/api/text-providers') return Promise.resolve(json({ providers: withTextModels ? [textRoutingProvider] : withTextProvider ? [textProvider] : [] }));
    if (textAdmin && withTextModels && url.pathname === '/api/text-routing') return Promise.resolve(json(textRouting));
    if (withTextModels && url.pathname === '/api/text-models') return Promise.resolve(json(textListing));
    if (libraryGated && url.pathname === '/api/prompts') return Promise.resolve(json({ error: 'Not found' }, 404));
    if (textAdmin && url.pathname === '/api/text-routing') return Promise.resolve(json({
      defaults: { byTask: {} }, efforts: { byTask: {} }, writers: {}, imageModels: models.map(({ id, name }) => ({ id, label: name })),
    } satisfies TextRoutingResponse));
    if (noTextModels && url.pathname === '/api/text-models') return Promise.resolve(json({
      models: [], tasks: [], defaults: { byTask: {} }, writers: {}, lockedWriters: [],
    } satisfies TextModelsResponse));
    if (url.pathname === '/api/models' && motionParams.has('holdModels')) {
      const probe = window as Window & { __studioModelReads?: number };
      probe.__studioModelReads = (probe.__studioModelReads ?? 0) + 1;
      return new Promise<Response>(resolve => {
        window.addEventListener('studio:models', event => {
          const result: unknown = (event as CustomEvent<unknown>).detail;
          resolve(result === 'error' ? json({ error: 'Model list could not be read' }, 400)
            : json(result === 'empty' ? [] : inventory));
        }, { once: true });
      });
    }
    if (url.pathname === '/api/models' && modelsFailures > 0) {
      modelsFailures -= 1;
      const failure = json({ error: 'Models unavailable' }, 503);
      failure.headers.set('X-Request-Id', modelsFailures > 0 ? 'fedcba987654' : 'abcdef123456');
      return Promise.resolve(failure);
    }
    if (url.pathname === '/api/models') return modelsDelay > 0
      ? new Promise((resolve) => { window.setTimeout(() => { resolve(json(inventory)); }, modelsDelay); })
      : Promise.resolve(json(inventory));
    if (url.pathname === '/api/collections') {
      if ('__studioUnopenedWork' in window && new Headers(init?.headers).get('X-Atelier-Work') === '1') {
        return Promise.resolve(json({ ...scopes, activeWork: [
          { id: 'campaign-active', modelId: 'local-test-alpha', status: 'running', pending: ['campaign-1'] },
          { id: 'campaign-queued', modelId: 'local-test-alpha', status: 'queued', pending: ['campaign-2'] },
        ] }));
      }
      return Promise.resolve(json(scopes));
    }
    if (url.pathname === '/api/prompts') return Promise.resolve(json(emptyLibrary ? { templates: [], variableLists: [], dimensions: [] } : studioLibrary));
    if (url.pathname === '/api/history') {
      if (historyError || historyDown) {
        return Promise.resolve(json({ error: 'History unavailable' }, 503));
      }
      if (emptyHistory) return Promise.resolve(json({ items: [], nextCursor: null }));
      const scope = url.searchParams.get('collectionId');
      const pinned = url.searchParams.get('pinned');
      const query = (url.searchParams.get('q') ?? '').toLowerCase();
      const live = [...feed, ...generatedRows.values()]
        .map((batch) => (patched.has(batch.id) ? { ...batch, ...patched.get(batch.id) } : batch))
        .map((batch) => (archived.size === 0 ? batch : { ...batch, tiles: batch.tiles.filter((tile) => !archived.has(tile.id)) }))
        .filter((batch) => batch.tiles.length > 0);
      const items = live.filter((batch) => (scope === null || (scope === 'null' ? batch.collectionId === null : batch.collectionId === scope))
        && (pinned !== 'true' || batch.pinned)
        && (!query || batch.prompt.toLowerCase().includes(query)));
      const historyItems = delayedMedia ? items.map((batch) => ({ ...batch, tiles: batch.tiles.map((tile) => ({ ...tile, url: `/e2e/motion-image.svg?id=${tile.id}` })) })) : items;
      const newestFirst = [...historyItems].reverse();
      if (motionParams.get('holdHistory') === '1') {
        return new Promise(resolve => {
          window.addEventListener('studio-release-history', () => {
            motionParams.delete('holdHistory');
            resolve(json({ items: newestFirst, nextCursor: null }));
          }, { once: true });
        });
      }
      if (!paged) return Promise.resolve(json({ items: newestFirst, nextCursor: null }));
      const offset = Number(url.searchParams.get('cursor') ?? 0);
      const end = offset + Number(url.searchParams.get('limit') ?? 30);
      const page = json({ items: newestFirst.slice(offset, end), nextCursor: end < newestFirst.length ? String(end) : null });
      if (offset === 0 || pageDelay === 0) return Promise.resolve(page);
      return new Promise((resolve) => { setTimeout(() => { resolve(page); }, pageDelay); });
    }
    if (url.pathname === '/api/archive') return Promise.resolve(json({ items: [], nextCursor: null, total: 0 }));
    return Promise.resolve(json({ error: 'Unavailable in offline preview' }, 404));
  }, {
    // Bun augments fetch with this method. Keep the preview fully offline.
    preconnect: () => Promise.resolve(),
  });
  window.fetch = offlineFetch;
  return generatedRows;
}
