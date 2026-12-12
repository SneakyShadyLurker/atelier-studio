import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { RATIO_VALUES } from '@atelier/shared';
import { buildWorkflow } from './template';
import { BUILTIN_MODELS_DIR, loadBuiltinCatalog, loadLocalModelCatalog } from './catalog';
import { RATIO_MAPS, type RatioDims } from './ratioMaps';

// The row is an enabled bundled row: the default catalog registers it.
const { models: LOCAL_MODELS } = loadBuiltinCatalog();

const _row = LOCAL_MODELS.find((m) => m.id === 'ideogram-4-6');
if (!_row) throw new Error('ideogram-4-6 row missing from LOCAL_MODELS');
const row = _row;
const workflowText = readFileSync(row.workflowPath, 'utf8');
if (row.referenceWorkflowPath === undefined) throw new Error('ideogram-4-6 has no reference graph');
const referenceText = readFileSync(row.referenceWorkflowPath, 'utf8');
const referencePlaceholders = row.referenceRequiredPlaceholders ?? [];

interface Node {
  class_type: string;
  inputs: Record<string, unknown>;
}

type Link = [string, number];

const params = { prompt: 'A poster reading "OPEN LATE" above a neon diner', seed: 2026, width: 1728, height: 2304, count: 1, steps: row.defaultSteps };

function build(text = workflowText, extra: Record<string, unknown> = {}, placeholders = row.requiredPlaceholders): Record<string, Node> {
  return buildWorkflow(text, { ...params, ...extra }, placeholders) as Record<string, Node>;
}

function nodeOf(graph: Record<string, Node>, id: string): Node {
  const value = graph[id];
  if (!value) throw new Error(`missing node ${id}`);
  return value;
}

function linked(graph: Record<string, Node>, from: Node, input: string): Node {
  const link = from.inputs[input] as Link;
  expect(Array.isArray(link)).toBe(true);
  expect(link[1]).toBe(0);
  return nodeOf(graph, link[0]);
}

function single(graph: Record<string, Node>, classType: string): Node {
  const matches = Object.values(graph).filter((n) => n.class_type === classType);
  expect(matches).toHaveLength(1);
  const [match] = matches;
  if (!match) throw new Error(`missing ${classType}`);
  return match;
}

function expectLinksResolve(graph: Record<string, Node>): void {
  for (const node of Object.values(graph)) {
    for (const value of Object.values(node.inputs)) {
      if (Array.isArray(value)) expect(graph[value[0] as string]).toBeDefined();
    }
  }
}

describe('Ideogram 4.6 row', () => {
  test('the opt-in CK row shares weights and changes only the 8 MP base graph attention path', () => {
    const id = 'ideogram-4-6-ck';
    expect(loadBuiltinCatalog().byId.has(id)).toBe(false);
    const catalog = loadLocalModelCatalog({ builtinDir: BUILTIN_MODELS_DIR, enableModels: [id] });
    const ck = catalog.byId.get(id);
    if (!ck) throw new Error('opt-in CK row missing');
    expect(ck).toMatchObject({
      name: 'Ideogram 4.6 CK · 8 MP', family: 'ideogram', order: 98, residencyKey: row.id,
      ratioMap: 'ideogram-8mp', ratioDims: RATIO_MAPS['ideogram-8mp'], defaultRatio: row.defaultRatio,
      defaultSteps: 12, defaultCount: 1, batched: false, saveImageNodeId: row.saveImageNodeId,
      requiredClipType: row.requiredClipType, requiredModelFiles: row.requiredModelFiles,
      requiredPlaceholders: row.requiredPlaceholders, supportedRatios: row.supportedRatios,
    });
    expect(ck.referenceWorkflowPath).toBeUndefined();
    expect(ck.resolutionDims).toBeUndefined();
    const dimensions = ck.ratioDims['3:4'];
    expect(dimensions).toEqual({ width: 2496, height: 3328 });
    const expected = build(workflowText, dimensions);
    expected['10'] = { class_type: 'ModelAttentionBackend', inputs: { model: ['1', 0], attention: 'comfy kitchen attention' } };
    nodeOf(expected, '14').inputs.model = ['10', 0];
    expect(build(readFileSync(ck.workflowPath, 'utf8'), dimensions, ck.requiredPlaceholders)).toEqual(expected);
  });

  test('is an enabled, unbatched local image row in its own family', () => {
    expect(row).toMatchObject({
      name: 'Ideogram 4.6',
      family: 'ideogram',
      order: 97,
      saveImageNodeId: '9',
      defaultSteps: 12,
      ratioMap: 'ideogram-4mp',
      defaultRatio: '3:4',
      batched: false,
      defaultCount: 1,
      maxReferenceImages: 3,
      defaultResolution: '4mp',
      defaultReferenceResolution: '4mp',
      referencePixelLimits: { each: 16_777_216, total: 20_971_520 },
      requiredClipType: 'ideogram4',
    });
    expect(row.supportedRatios).toEqual([...RATIO_VALUES]);
    expect(row.requiredPlaceholders).toEqual(['{{prompt}}', '{{seed}}', '{{width}}', '{{height}}', '{{steps}}']);
    expect(row.requiredModelFiles).toEqual([
      'ideogram_4.6_int8_convrot.safetensors',
      'qwen3vl_8b_int8_convrot.safetensors',
      'flux2-vae.safetensors',
    ]);
    expect(row.outputLongEdge).toBeUndefined();
    expect(row.residencyKey).toBeUndefined();
    expect(row.resolutionDims).toEqual({
      '4mp': RATIO_MAPS['ideogram-4mp'],
      '8mp': RATIO_MAPS['ideogram-8mp'],
      '16mp': RATIO_MAPS['ideogram-16mp'],
    });
  });

  test('every size sits on the 32 px reference grid within the model output limits', () => {
    const maps: [string, RatioDims][] = Object.entries(RATIO_MAPS).filter(([name]) => name.startsWith('ideogram-'));
    expect(maps.map(([name]) => name)).toEqual(['ideogram-4mp', 'ideogram-8mp', 'ideogram-16mp']);
    for (const [, map] of maps) {
      for (const { width, height } of Object.values(map)) {
        expect(width % 32).toBe(0);
        expect(height % 32).toBe(0);
        for (const side of [width, height]) {
          expect(side).toBeGreaterThanOrEqual(256);
          expect(side).toBeLessThanOrEqual(8192);
        }
        expect(width * height).toBeLessThanOrEqual(16_777_216);
        expect(Math.max(width, height) / Math.min(width, height)).toBeLessThanOrEqual(6);
      }
    }
  });

  test('loaders bind the INT8 DiT, the Qwen3-VL encoder as ideogram4 and the FLUX.2 VAE', () => {
    const graph = build();
    expect(single(graph, 'UNETLoader').inputs).toEqual({ unet_name: 'ideogram_4.6_int8_convrot.safetensors', weight_dtype: 'default' });
    expect(single(graph, 'CLIPLoader').inputs).toEqual({ clip_name: 'qwen3vl_8b_int8_convrot.safetensors', type: 'ideogram4', device: 'default' });
    expect(single(graph, 'VAELoader').inputs).toEqual({ vae_name: 'flux2-vae.safetensors' });
  });

  test('samples euler on the Ideogram schedule with one guidance-free guider and no negative branch', () => {
    const graph = build();
    const sampler = single(graph, 'SamplerCustomAdvanced');
    expect(linked(graph, sampler, 'sampler')).toEqual({ class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } });
    expect(linked(graph, sampler, 'sigmas')).toEqual({
      class_type: 'Ideogram4Scheduler',
      inputs: { steps: 12, width: params.width, height: params.height, mu: 1.25, std: 2.25, alpha: 0.25 },
    });
    expect(linked(graph, sampler, 'noise')).toEqual({ class_type: 'RandomNoise', inputs: { noise_seed: params.seed } });
    const guider = linked(graph, sampler, 'guider');
    expect(guider.class_type).toBe('BasicGuider');
    expect(linked(graph, guider, 'model').class_type).toBe('UNETLoader');
    const encode = linked(graph, guider, 'conditioning');
    expect(encode).toEqual({ class_type: 'CLIPTextEncode', inputs: { clip: ['2', 0], text: params.prompt } });
    expect(single(graph, 'CLIPTextEncode')).toBe(encode);
    expect(linked(graph, sampler, 'latent_image')).toEqual({
      class_type: 'EmptyFlux2LatentImage', inputs: { width: params.width, height: params.height, batch_size: 1 },
    });
    for (const absent of ['ModelAttentionBackend', 'CFGGuider', 'KSampler', 'ConditioningZeroOut']) {
      expect(Object.values(graph).some((n) => n.class_type === absent)).toBe(false);
    }
    const decode = linked(graph, nodeOf(graph, row.saveImageNodeId), 'images');
    expect(decode.class_type).toBe('VAEDecode');
    expectLinksResolve(graph);
  });

  test('the reference graph appends each picture, resized to the 32 grid, and snaps unchanged pixels back to the first', () => {
    const graph = build(referenceText, { referenceImages: ['job:a', 'job:b', 'job:c'] }, referencePlaceholders);
    const references = single(graph, 'ReferenceMultiLatent');
    expect(references.inputs).toMatchObject({ positive: ['4', 0], vae: ['3', 0], resolution: 'keep resolution' });
    ['job:a', 'job:b', 'job:c'].forEach((token, slot) => {
      const resize = linked(graph, references, `images.image${slot}`);
      expect(resize.class_type).toBe('ResizeImageMaskNode');
      expect(resize.inputs).toMatchObject({ resize_type: 'stretch to multiple', 'resize_type.multiple': 32, scale_method: 'lanczos' });
      expect(linked(graph, resize, 'input')).toEqual({ class_type: 'LoadImage', inputs: { image: token } });
    });
    expect(linked(graph, single(graph, 'BasicGuider'), 'conditioning')).toBe(references);
    const snapback = linked(graph, nodeOf(graph, row.saveImageNodeId), 'images');
    expect(snapback).toEqual({
      class_type: 'Ideogram46Snapback',
      inputs: { image: ['8', 0], reference: ['20', 0], change_threshold: 15, blur: 8, feather: 60, shade_match: true },
    });
    // Everything else is the base graph: same weights, sampler, size and latent.
    const base = build();
    for (const id of ['1', '2', '3', '4', '6', '7', '8', '13', '15', '16']) expect(nodeOf(graph, id)).toEqual(nodeOf(base, id));
    expectLinksResolve(graph);
  });

  test('an empty slot takes its loader and resize node with it and leaves the consumer the supplied pictures only', () => {
    for (const count of [1, 2]) {
      const referenceImages = ['job:a', 'job:b'].slice(0, count);
      const graph = build(referenceText, { referenceImages }, referencePlaceholders);
      const references = single(graph, 'ReferenceMultiLatent');
      expect(Object.keys(references.inputs).filter((name) => name.startsWith('images.')))
        .toEqual(referenceImages.map((_, slot) => `images.image${slot}`));
      expect(Object.values(graph).filter((n) => n.class_type === 'LoadImage')).toHaveLength(count);
      expect(Object.values(graph).filter((n) => n.class_type === 'ResizeImageMaskNode')).toHaveLength(count);
      // The consumer keeps its other links.
      expect(references.inputs).toMatchObject({ positive: ['4', 0], vae: ['3', 0] });
      expectLinksResolve(graph);
    }
    const one = build(referenceText, { referenceImages: ['job:a'] }, referencePlaceholders);
    expect(Object.keys(one).filter((id) => ['20', '21', '22', '23', '24', '25'].includes(id)).sort()).toEqual(['20', '23']);
  });
});
