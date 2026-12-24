import type { Page } from '@playwright/test';
import type { Batch, MossPlan } from '@atelier/shared';
import { batches, models } from './fixture';

export const prompt = 'Front and back studio portraits of a violinist.';
export const modelId = 'moss-base';
export const plan = {
  version: 1, canvas: 'multi_panel', summary: prompt,
  subjects: [{ id: 'A', description: 'Violinist in a green coat' }],
  items: [
    { label: 'character', subjectId: 'A', caption: 'Front', bbox: [25, 30, 425, 970] },
    { label: 'character', subjectId: 'A', caption: 'Rear', bbox: [525, 30, 975, 970] },
  ],
} satisfies MossPlan;

declare global {
  interface Window { __mossPosts: Record<string, unknown[]> }
}

// Keep Studio's generation queue, SSE and local images. Only the model,
// source row and planning/review responses differ from the offline fixture.
export async function studio(page: Page, ideogram = false, fresh = false) {
  const local = models[1];
  const source = batches[3];
  if (!local || !source) throw new Error('Missing local Studio fixture');
  const model = { ...local, ...(ideogram ? { id: 'ideogram-4-6', name: 'Ideogram 4.6', ideogramLayout: true }
    : { id: modelId, name: 'MOSS Base', mossLayout: true }), defaultRatio: '1:1' as const, maxCountPerBatch: 4 };
  const ideogramPlan = { scene: plan, background: 'A workshop.', aesthetics: 'candid', lighting: 'Daylight.', medium: 'photograph', treatment: 'Eye level.' };
  const original: Batch = { ...source, modelId: model.id, modelLabel: model.name, prompt, ...(ideogram
    ? { ideogram: { mode: 'diptych', boxes: true, plan: ideogramPlan, conditioning: 'Original caption' } }
    : { moss: { mode: 'diptych', plan } }) };
  await page.addInitScript(({ model, original, plan }) => {
    window.__mossPosts = {};
    let offline = window.fetch.bind(window);
    const fixture = async (input: RequestInfo | URL, init?: RequestInit) => {
      const { pathname } = new URL(input instanceof Request ? input.url : String(input), location.origin);
      if (init?.method === 'POST' && typeof init.body === 'string') {
        (window.__mossPosts[pathname] ??= []).push(JSON.parse(init.body));
      }
      if (pathname === '/api/models') return Response.json([model]);
      if (pathname === '/api/history') {
        const { items } = await (await offline(input, init)).json() as { items: Batch[] };
        return Response.json({ items: [...items.filter((b) => b.id.startsWith('studio-generated-')), original], nextCursor: null });
      }
      const done = (data: unknown) => new Response(':keepalive\n\nevent: done\ndata: ' + JSON.stringify(data) + '\n\n',
        { headers: { 'Content-Type': 'text/event-stream' } });
      if (pathname === '/api/moss/preview') return done({ prose: original.prompt, conditioning: plan.summary, plan });
      if (pathname === '/api/ideogram/preview') {
        const input = JSON.parse(typeof init?.body === 'string' ? init.body : '') as { options: NonNullable<Batch['ideogram']> };
        return done({ ...original.ideogram, ...input.options });
      }
      if (pathname === '/api/moss/curate' || pathname === '/api/ideogram/curate') return done({ results: [
        { tileId: original.tiles[1]?.id, score: 97, reason: 'Matching coat', issues: [] },
        { tileId: original.tiles[0]?.id, score: 42, reason: 'Different coats', issues: ['Continuity'] },
      ] });
      if (pathname === '/api/prompts/characters/brainstorm') {
        return new Response('event: prompt\ndata: {"index":0,"text":"Two views of a violinist"}\n\nevent: done\ndata: {"count":1}\n\n',
          { headers: { 'Content-Type': 'text/event-stream' } });
      }
      return offline(input, init);
    };
    Object.defineProperty(window, 'fetch', { configurable: true, get: () => fixture, set: (value: typeof fetch) => { offline = value; } });
  }, { model, original, plan });
  await page.goto('/e2e/studio/index.html?generate=1&textModels=1' + (fresh ? '&defaultLook=1' : ''));
}

export const posts = (page: Page, path: string) => page.evaluate((path) => window.__mossPosts[path] ?? [], path);
