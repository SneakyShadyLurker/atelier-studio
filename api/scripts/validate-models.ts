import { readFileSync, statSync } from 'node:fs';
import { REFERENCE_IMAGE_PLACEHOLDERS } from '../src/providers/comfyui.config';
import { LocalModelCatalogError, loadLocalModelCatalog, modelGraphPaths, type LocalModelDef } from '../src/providers/comfyui/catalog';
import { loadWorkerAllowedNodes } from '../src/providers/comfyui/graph';
import { submissionNodeClass } from '../src/providers/comfyui/privacy';

// Usage: bun run api/scripts/validate-models.ts <dir> [--builtin <dir>]
//
// Without --builtin, <dir> is read as a built-in model directory. With it,
// <dir> is an external directory merged over the built-ins, as at startup.
// Runs the startup catalog checks over every manifest (disabled ones too),
// then the per-family recipe invariants and the worker node allowlist.
// Exit 0 clean, 1 on failure (file paths and reasons only), 2 on usage error.

interface Node {
  class_type: string;
  inputs: Record<string, unknown>;
}
type Graph = Record<string, Node>;

const STEP_CACHE = /EasyCache|LazyCache/;

function linkedNode(graph: Graph, value: unknown): Node | undefined {
  if (!Array.isArray(value) || typeof value[0] !== 'string') return undefined;
  return graph[value[0]];
}

function nodesOf(graph: Graph, classType: string): Node[] {
  return Object.values(graph).filter((node) => node.class_type === classType);
}

function sameLink(a: unknown, b: unknown): boolean {
  return Array.isArray(a) && Array.isArray(b) && a.length === 2 && a[0] === b[0] && a[1] === b[1];
}

// A MOSS base pass is either the {{steps}} KSampler or a SamplerCustom whose
// sigmas come from a BasicScheduler at {{steps}}.
function mossBaseSamplers(graph: Graph): Node[] {
  const custom = nodesOf(graph, 'SamplerCustom').filter((node) => {
    const sigmas = linkedNode(graph, node.inputs.sigmas);
    return sigmas?.class_type === 'BasicScheduler' && sigmas.inputs.steps === '{{steps}}';
  });
  return [...nodesOf(graph, 'KSampler').filter((node) => node.inputs.steps === '{{steps}}'), ...custom];
}

// The SamplerCustom form samples er_sde with extra noise: SamplerER_SDE on
// ER-SDE at s_noise 1.0 to 1.1 over simple sigmas for the sampler's own model.
function checkMossSamplerCustom(graph: Graph, sampler: Node, fail: (reason: string) => void): void {
  const erSde = linkedNode(graph, sampler.inputs.sampler);
  const sNoise = erSde?.inputs.s_noise;
  if (erSde?.class_type !== 'SamplerER_SDE' || erSde.inputs.solver_type !== 'ER-SDE'
    || typeof sNoise !== 'number' || sNoise < 1 || sNoise > 1.1) {
    fail('SamplerCustom samples with SamplerER_SDE on ER-SDE at s_noise 1.0 to 1.1');
  }
  const sigmas = linkedNode(graph, sampler.inputs.sigmas);
  if (sigmas?.inputs.scheduler !== 'simple' || sigmas.inputs.denoise !== 1 || !sameLink(sigmas.inputs.model, sampler.inputs.model)) {
    fail("SamplerCustom sigmas come from a BasicScheduler on simple at denoise 1.0 on the sampler's model");
  }
  if (sampler.inputs.add_noise !== true || sampler.inputs.noise_seed !== '{{seed}}') fail('SamplerCustom adds noise seeded by {{seed}}');
}

const MOSS_SKIP_LAYERS: ReadonlySet<unknown> = new Set(['22', '22, 24']);

// Reference adapters use distinct upstream recipes. Keep those exceptions
// separate from the photographic text-to-image recipe.
function checkMossReference(graph: Graph, model: LocalModelDef, sampler: Node, fail: (reason: string) => void): void {
  const pos = linkedNode(graph, sampler.inputs.positive);
  const neg = linkedNode(graph, sampler.inputs.negative);
  const skip = linkedNode(graph, sampler.inputs.model);
  const slots = REFERENCE_IMAGE_PLACEHOLDERS.slice(0, model.maxReferenceImages ?? 1);
  const edit = pos?.class_type === 'TextEncodeMOSSImageEdit';
  const adapter = edit ? 'moss_image_edit_lora_rank_64_bf16.safetensors' : 'moss_image_color_depth_control.safetensors';
  const patch = linkedNode(graph, skip?.inputs.model);
  const tsr = linkedNode(graph, patch?.inputs.model);
  const lora = edit ? patch : linkedNode(graph, tsr?.inputs.model);
  if (skip?.class_type !== 'SkipLayerGuidanceDiTSimple' || skip.inputs.single_layers !== (edit ? '22' : '24')
    || lora?.class_type !== 'LoraLoaderModelOnly' || lora.inputs.lora_name !== adapter || lora.inputs.strength_model !== 1
    || !model.requiredModelFiles.includes(adapter)
    || linkedNode(graph, lora.inputs.model)?.inputs.unet_name !== 'moss_image_sft_int8_convrot.safetensors'
    || nodesOf(graph, 'LoadImage').length !== slots.length) {
    fail('MOSS reference graphs require the matching SFT adapter, guidance layer and one loader per slot');
  }
  if (edit) {
    if (sampler.class_type !== 'KSampler' || sampler.inputs.cfg !== 4 || sampler.inputs.sampler_name !== 'euler'
      || sampler.inputs.scheduler !== 'normal' || pos.inputs.prompt !== '{{prompt}}' || neg === pos) {
      fail('MOSS edit requires Euler/normal at CFG 4 with separate conditioning branches');
    }
    for (const encoder of [pos, neg]) {
      if (encoder?.class_type !== 'TextEncodeMOSSImageEdit' || encoder.inputs.edit_format !== 'Moss-Image-Edit'
        || linkedNode(graph, encoder.inputs.vae)?.class_type !== 'VAELoader'
        || linkedNode(graph, encoder.inputs.clip)?.class_type !== 'CLIPLoader'
        || !slots.every((slot, i) => {
          const resize = linkedNode(graph, encoder.inputs[`images.image_${i}`]);
          return resize?.class_type === 'ResizeImageMaskNode' && resize.inputs['resize_type.multiple'] === 16
            && linkedNode(graph, resize.inputs.input)?.inputs.image === slot;
        })) fail('MOSS edit requires ordered pictures and the matching edit format on both branches');
    }
    return;
  }
  if (pos?.class_type !== 'MOSSImageControl' || pos !== neg || !Array.isArray(sampler.inputs.positive)
    || !sameLink(sampler.inputs.positive, [sampler.inputs.positive[0], 0])
    || !sameLink(sampler.inputs.negative, [sampler.inputs.positive[0], 1])
    || sampler.class_type !== 'SamplerCustom' || sampler.inputs.cfg !== 3
    || patch?.class_type !== 'ModelSamplingAuraFlow' || patch.inputs.shift !== 5
    || tsr?.class_type !== 'TemporalScoreRescaling' || tsr.inputs.tsr_k !== 0.95 || tsr.inputs.tsr_sigma !== 1
    || linkedNode(graph, pos.inputs.positive)?.inputs.text !== '{{prompt}}'
    || linkedNode(graph, pos.inputs.negative)?.class_type !== 'CLIPTextEncode'
    || linkedNode(graph, pos.inputs.vae)?.class_type !== 'VAELoader'
    || pos.inputs.strength !== 1 || pos.inputs.start_percent !== 0 || pos.inputs.end_percent !== 0.6
    || slots.length > 2 || !slots.every((slot, i) => {
      const color = i === 0 && slots.length === 2;
      const resize = linkedNode(graph, pos.inputs[color ? 'color_map' : 'depth_map']);
      return resize?.class_type === 'ImageScale' && resize.inputs.width === '{{width}}' && resize.inputs.height === '{{height}}'
        && resize.inputs.upscale_method === (color ? 'nearest-exact' : 'bilinear')
        && linkedNode(graph, resize.inputs.image)?.inputs.image === slot;
    })) fail('MOSS control requires both conditioning branches and ordered maps fitted to the canvas');
}

function checkMoss(graph: Graph, model: LocalModelDef, fail: (reason: string) => void): void {
  if (model.requiredClipType !== 'moss_image') fail('moss rows require requiredClipType moss_image');
  const samplers = nodesOf(graph, 'KSampler');
  if (new Set(samplers.map((node) => node.inputs.sampler_name)).size > 1) fail('every KSampler in a graph shares one sampler');
  const bases = mossBaseSamplers(graph);
  const sampler = bases[0];
  if (sampler === undefined) { fail('graph has no {{steps}} KSampler or SamplerCustom base sampler'); return; }
  if (bases.length > 1) { fail('graph has more than one base sampler'); return; }
  const custom = sampler.class_type === 'SamplerCustom';
  if (custom) {
    checkMossSamplerCustom(graph, sampler, fail);
    if (samplers.some((node) => node.inputs.sampler_name !== 'er_sde')) fail('a KSampler after a SamplerCustom base pass samples with er_sde');
  }
  if (model.requiresReferenceImages) {
    checkMossReference(graph, model, sampler, fail);
    return;
  }
  const cfg = sampler.inputs.cfg;
  if (typeof cfg !== 'number') { fail('base sampler has no numeric cfg'); return; }
  const negative = linkedNode(graph, sampler.inputs.negative);
  const slg = nodesOf(graph, 'SkipLayerGuidanceDiTSimple');
  if (cfg === 1) {
    if (negative?.class_type !== 'ConditioningZeroOut') fail('cfg 1.0 requires a ConditioningZeroOut negative');
    if (slg.length > 0) fail('skip-layer guidance is inert at cfg 1.0');
  } else if (negative?.class_type !== 'CLIPTextEncode') {
    fail('cfg above 1.0 requires a real CLIPTextEncode negative');
  }
  if (slg.length > 0) {
    if (!custom && sampler.inputs.sampler_name !== 'er_sde') fail('skip-layer guidance graphs sample with er_sde');
    if (slg.some((node) => !MOSS_SKIP_LAYERS.has(node.inputs.single_layers))) fail('skip-layer guidance targets single blocks 22 or 22, 24');
  }
}

// MiniMax H3 Image: the conditioning node encodes the prompt and emits the
// latent, and the model's ComfyUI implementation renders batch size 1 only.
// The same node takes the reference images: `images.image_N` is <Picture N> in
// the prompt, and with the VAE connected each one is also a reference latent.
// The checkpoint is step-distilled, so it samples with LCM, which re-noises
// between steps: an ODE solver such as Euler on the same sigmas over-sharpens
// skin and ages faces. Guidance is fixed at 1, so the guider takes no negative.
// Text-to-image runs in edit mode: plain text conditioning renders crusty skin,
// spurious moles and blocky hair, and the sampler is tuned for the edit path.
// The base graph therefore feeds one black 512x512 EmptyImage as image_1
// without the VAE, so it only adds vision tokens to the text encoder and
// anchors no reference latent (matched-seed A/B, 2026-11-22).
function checkH3Image(graph: Graph, text: string, kind: string, model: LocalModelDef, fail: (reason: string) => void): void {
  if (model.requiredClipType !== 'minimax') fail('h3image rows require requiredClipType minimax');
  if (text.includes('{{count}}') || nodesOf(graph, 'RepeatLatentBatch').length > 0) {
    fail('h3image graphs render one image: MiniMax H3 supports batch size 1 only');
  }
  if (nodesOf(graph, 'CLIPTextEncode').length > 0) fail('h3image graphs encode through MiniMaxH3ImageConditioning, not CLIPTextEncode');
  const samplers = nodesOf(graph, 'SamplerCustomAdvanced');
  const sampler = samplers[0];
  if (samplers.length !== 1 || sampler === undefined || nodesOf(graph, 'KSampler').length > 0) {
    fail('h3image graphs run exactly one SamplerCustomAdvanced and no KSampler');
    return;
  }
  const lcm = linkedNode(graph, sampler.inputs.sampler);
  if (lcm?.class_type !== 'SamplerLCM' || lcm.inputs.s_noise !== 1.1 || lcm.inputs.s_noise_end !== 0.9 || lcm.inputs.noise_clip_std !== 0) {
    fail('h3image graphs sample with SamplerLCM at s_noise 1.1 to 0.9 without noise clipping');
  }
  const sigmas = linkedNode(graph, sampler.inputs.sigmas);
  if (nodesOf(graph, 'BasicScheduler').length !== 1 || sigmas?.class_type !== 'BasicScheduler'
    || sigmas.inputs.scheduler !== 'simple' || sigmas.inputs.steps !== '{{steps}}' || sigmas.inputs.denoise !== 1) {
    fail('h3image sigmas come from one BasicScheduler on simple at {{steps}} and denoise 1.0');
  }
  const noise = linkedNode(graph, sampler.inputs.noise);
  if (nodesOf(graph, 'RandomNoise').length !== 1 || noise?.class_type !== 'RandomNoise' || noise.inputs.noise_seed !== '{{seed}}') {
    fail('h3image noise comes from one RandomNoise seeded by {{seed}}');
  }
  const conditioning = nodesOf(graph, 'MiniMaxH3ImageConditioning');
  const guider = linkedNode(graph, sampler.inputs.guider);
  const positive = guider?.inputs.conditioning;
  if (nodesOf(graph, 'BasicGuider').length !== 1 || nodesOf(graph, 'CFGGuider').length > 0 || guider?.class_type !== 'BasicGuider'
    || linkedNode(graph, positive)?.class_type !== 'MiniMaxH3ImageConditioning' || !Array.isArray(positive) || positive[1] !== 0) {
    fail("h3image graphs run one guidance-free BasicGuider on the conditioning node's output 0");
  }
  const latent = sampler.inputs.latent_image;
  if (conditioning.length !== 1 || linkedNode(graph, latent)?.class_type !== 'MiniMaxH3ImageConditioning'
    || !Array.isArray(latent) || latent[1] !== 1) {
    fail('one MiniMaxH3ImageConditioning feeds the sampler latent from output 1');
  }
  const pictures = Object.entries(conditioning[0]?.inputs ?? {}).filter(([name]) => name.startsWith('images.'));
  if (kind === 'reference') {
    const slots = REFERENCE_IMAGE_PLACEHOLDERS.slice(0, model.maxReferenceImages ?? 1);
    const ordered = pictures.length === slots.length && slots.every((token, slot) => {
      const loader = linkedNode(graph, conditioning[0]?.inputs[`images.image_${slot + 1}`]);
      return loader?.class_type === 'LoadImage' && loader.inputs.image === token;
    });
    if (!ordered) fail('h3image reference slots feed MiniMaxH3ImageConditioning images.image_N from LoadImage in order');
    if (nodesOf(graph, 'LoadImage').length !== slots.length) fail('h3image graphs load one image per reference slot');
    if (nodesOf(graph, 'EmptyImage').length > 0) fail('h3image reference graphs take no edit-mode placeholder image');
    if (linkedNode(graph, conditioning[0]?.inputs.vae)?.class_type !== 'VAELoader') {
      fail('h3image reference graphs connect the VAE so pictures anchor as reference latents');
    }
  } else {
    const trigger = linkedNode(graph, conditioning[0]?.inputs['images.image_1']);
    if (pictures.length !== 1 || nodesOf(graph, 'EmptyImage').length !== 1 || trigger?.class_type !== 'EmptyImage'
      || trigger.inputs.width !== 512 || trigger.inputs.height !== 512 || trigger.inputs.batch_size !== 1 || trigger.inputs.color !== 0) {
      fail('h3image base graphs feed one black 512x512 EmptyImage as images.image_1 to run in edit mode');
    }
    if (conditioning[0]?.inputs.vae !== undefined) fail('h3image base graphs leave the VAE off the conditioning node so the placeholder anchors no latent');
    if (nodesOf(graph, 'LoadImage').length > 0) fail('h3image base graphs load no image');
  }
}

// Ideogram 4.6: the official recipe is euler on the model's own schedule
// (12 steps, mu 1.25, std 2.25, alpha 0.25, shifted by the render size), one
// pass per step with no CFG and no negative prompt. A row may tune mu, std and
// alpha within the scheduler node's own input ranges (a LoRA row can follow its
// creator's schedule); steps, width and height stay the request's. The official
// templates set no attention backend. Only the opt-in CK base graph uses one.
// Other guiders read the UNETLoader directly or through LoraLoaderModelOnly
// nodes. A LoRA never touches the text encoder. With reference pictures, each picture is resized to a
// multiple of 32 (one reference token per 32x32 tile) and appended to the
// positive conditioning by one ReferenceMultiLatent, which ignores the
// pictures without its VAE. Ideogram46Snapback then restores the pixels the
// edit left unchanged from the first picture. The model takes at most
// 16,777,216 px per picture and 20,971,520 px (20,480 tokens) across them.
// Ideogram4Scheduler's own input ranges (ComfyUI comfy_extras/nodes_ideogram4.py).
const IDEOGRAM_MU = [-10, 10] as const;
const IDEOGRAM_STD = [0.1, 5] as const;
const IDEOGRAM_ALPHA = [0, 2] as const;
function inRange(value: unknown, [min, max]: readonly [number, number]): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}
const IDEOGRAM_REFERENCE_EACH = 16_777_216;
const IDEOGRAM_REFERENCE_TOTAL = 20_971_520;

// The node a model link starts from, looking back through LoraLoaderModelOnly
// nodes. A chain that loops ends on a LoRA node, which is no model source.
function modelSource(graph: Graph, value: unknown): Node | undefined {
  const seen = new Set<Node>();
  let node = linkedNode(graph, value);
  while (node?.class_type === 'LoraLoaderModelOnly' && !seen.has(node)) {
    seen.add(node);
    node = linkedNode(graph, node.inputs.model);
  }
  return node;
}

function checkIdeogram(graph: Graph, kind: string, model: LocalModelDef, fail: (reason: string) => void): void {
  if (model.requiredClipType !== 'ideogram4') fail('ideogram rows require requiredClipType ideogram4');
  const schedulers = nodesOf(graph, 'Ideogram4Scheduler');
  const samplers = nodesOf(graph, 'SamplerCustomAdvanced');
  const sampler = samplers.length === 1 ? samplers[0] : undefined;
  const sigmas = linkedNode(graph, sampler?.inputs.sigmas);
  if (schedulers.length !== 1 || sigmas?.class_type !== 'Ideogram4Scheduler' || sigmas.inputs.steps !== '{{steps}}'
    || sigmas.inputs.width !== '{{width}}' || sigmas.inputs.height !== '{{height}}'
    || !inRange(sigmas.inputs.mu, IDEOGRAM_MU) || !inRange(sigmas.inputs.std, IDEOGRAM_STD) || !inRange(sigmas.inputs.alpha, IDEOGRAM_ALPHA)) {
    fail('ideogram sigmas come from one Ideogram4Scheduler at {{steps}}, {{width}} x {{height}}, with mu, std and alpha numbers in the node\'s ranges (mu -10 to 10, std 0.1 to 5, alpha 0 to 2)');
  }
  const select = linkedNode(graph, sampler?.inputs.sampler);
  if (sampler === undefined || nodesOf(graph, 'KSampler').length > 0 || nodesOf(graph, 'KSamplerSelect').length !== 1
    || select?.class_type !== 'KSamplerSelect' || select.inputs.sampler_name !== 'euler') {
    fail('ideogram graphs run one SamplerCustomAdvanced on one KSamplerSelect euler and no KSampler');
  }
  const guider = linkedNode(graph, sampler?.inputs.guider);
  const ck = model.id === 'ideogram-4-6-ck' && kind === 'base';
  const backends = nodesOf(graph, 'ModelAttentionBackend');
  if (ck) {
    const backend = graph['10'];
    if (model.ratioMap !== 'ideogram-8mp' || model.resolutionDims !== undefined || model.referenceWorkflowPath !== undefined
      || backends.length !== 1 || backend?.class_type !== 'ModelAttentionBackend'
      || Object.keys(backend.inputs).length !== 2 || backend.inputs.attention !== 'comfy kitchen attention'
      || !sameLink(backend.inputs.model, ['1', 0]) || graph['1']?.class_type !== 'UNETLoader'
      || !sameLink(guider?.inputs.model, ['10', 0]) || !sameLink(sampler?.inputs.guider, ['14', 0])
      || !sameLink(graph['8']?.inputs.samples, ['7', 0]) || graph['7'] !== sampler || graph['8']?.class_type !== 'VAEDecode'
      || !sameLink(graph[model.saveImageNodeId]?.inputs.images, ['8', 0])) {
      fail('ideogram-4-6-ck requires its 8 MP text-only graph with one comfy kitchen attention backend between the UNETLoader and BasicGuider');
    }
  } else if (backends.length > 0) fail('ideogram graphs carry no ModelAttentionBackend');
  if (nodesOf(graph, 'BasicGuider').length !== 1 || nodesOf(graph, 'CFGGuider').length > 0 || guider?.class_type !== 'BasicGuider'
    || (!ck && modelSource(graph, guider.inputs.model)?.class_type !== 'UNETLoader')) {
    fail('ideogram graphs run one guidance-free BasicGuider on the model');
  }
  const encoders = nodesOf(graph, 'CLIPTextEncode');
  if (encoders.length !== 1 || linkedNode(graph, encoders[0]?.inputs.clip)?.class_type !== 'CLIPLoader') {
    fail('ideogram graphs encode the prompt once, through a CLIPTextEncode reading the CLIPLoader directly');
  }
  const conditioning = linkedNode(graph, guider?.inputs.conditioning);
  if (kind !== 'reference') {
    if (conditioning?.class_type !== 'CLIPTextEncode') fail('ideogram base graphs condition the BasicGuider on the CLIPTextEncode');
    return;
  }
  const appenders = nodesOf(graph, 'ReferenceMultiLatent');
  const appender = appenders[0];
  if (appenders.length !== 1 || appender === undefined || conditioning !== appender
    || linkedNode(graph, appender.inputs.positive)?.class_type !== 'CLIPTextEncode'
    || linkedNode(graph, appender.inputs.vae)?.class_type !== 'VAELoader' || appender.inputs.resolution !== 'keep resolution') {
    fail('ideogram reference graphs append the pictures through one ReferenceMultiLatent with the VAE at keep resolution, conditioning the BasicGuider');
  }
  const slots = REFERENCE_IMAGE_PLACEHOLDERS.slice(0, model.maxReferenceImages ?? 1);
  const pictures = Object.keys(appender?.inputs ?? {}).filter((name) => name.startsWith('images.'));
  const ordered = pictures.length === slots.length && slots.every((token, slot) => {
    const resize = linkedNode(graph, appender?.inputs[`images.image${slot}`]);
    const loader = linkedNode(graph, resize?.inputs.input);
    return resize?.class_type === 'ResizeImageMaskNode' && resize.inputs.resize_type === 'stretch to multiple'
      && resize.inputs['resize_type.multiple'] === 32
      && loader?.class_type === 'LoadImage' && loader.inputs.image === token;
  });
  if (!ordered || nodesOf(graph, 'LoadImage').length !== slots.length) {
    fail('ideogram reference slots feed ReferenceMultiLatent images.imageN through a ResizeImageMaskNode (stretch to multiple, 32) from the LoadImage of the slot, in order');
  }
  const snapbacks = nodesOf(graph, 'Ideogram46Snapback');
  const snapback = linkedNode(graph, graph[model.saveImageNodeId]?.inputs.images);
  const first = linkedNode(graph, snapback?.inputs.reference);
  if (snapbacks.length !== 1 || snapback?.class_type !== 'Ideogram46Snapback'
    || linkedNode(graph, snapback.inputs.image)?.class_type !== 'VAEDecode'
    || first?.class_type !== 'LoadImage' || first.inputs.image !== slots[0]) {
    fail('ideogram reference graphs pass the decode through one Ideogram46Snapback against the first slot into the save node');
  }
  const limits = model.referencePixelLimits;
  if (limits === undefined || limits.each > IDEOGRAM_REFERENCE_EACH || limits.total > IDEOGRAM_REFERENCE_TOTAL) {
    fail('ideogram rows declare referencePixelLimits with each at most 16777216 and total at most 20971520');
  }
}

// A row with `outputLongEdge` renders at its ratio map's size and delivers a
// smaller image: the decoded frame goes through one ImageScaleBy into the save
// node. Lanczos is the only core method that is both anti-aliased and sharp
// when reducing (it runs through Pillow); bilinear and bicubic resample
// without anti-aliasing and alias at these factors.
function checkOutputScale(graph: Graph, model: LocalModelDef, fail: (reason: string) => void): void {
  const scalers = Object.entries(graph).filter(([, node]) => Object.values(node.inputs).includes('{{outputScale}}'));
  const [id, scaler] = scalers[0] ?? [];
  const save = graph[model.saveImageNodeId]?.inputs.images;
  if (scalers.length !== 1 || scaler?.class_type !== 'ImageScaleBy' || scaler.inputs.scale_by !== '{{outputScale}}'
    || scaler.inputs.upscale_method !== 'lanczos' || linkedNode(graph, scaler.inputs.image)?.class_type !== 'VAEDecode'
    || !Array.isArray(save) || save[0] !== id) {
    fail('{{outputScale}} drives one lanczos ImageScaleBy between the final VAEDecode and the save node');
  }
}

function checkVideo(graph: Graph, kind: string, model: LocalModelDef, fail: (reason: string) => void): void {
  if (model.requiredClipType !== 'minimax') fail('video rows require requiredClipType minimax');
  if (Object.values(graph).some((node) => STEP_CACHE.test(node.class_type))) fail('video graphs carry no step-reuse cache');
  if (nodesOf(graph, 'BasicGuider').length !== 1 || nodesOf(graph, 'CFGGuider').length > 0 || nodesOf(graph, 'KSampler').length > 0) {
    fail('video graphs run one guidance-free BasicGuider');
  }
  const shifts = nodesOf(graph, 'MiniMaxH3SigmaShift');
  if (shifts.length !== 1 || shifts[0]?.inputs.shift_video !== 12 || shifts[0].inputs.shift_audio !== 7) {
    fail('video graphs carry one MiniMaxH3SigmaShift at video 12 / audio 7');
  }
  const schedulers = nodesOf(graph, 'BasicScheduler');
  if (schedulers.length !== 1 || linkedNode(graph, schedulers[0]?.inputs.model)?.class_type !== 'MiniMaxH3SigmaShift') {
    fail('BasicScheduler consumes the sigma-shifted model');
  }
  if (kind === 'extend' && nodesOf(graph, 'MiniMaxH3AddGuide').length === 0) fail('extend graphs anchor through MiniMaxH3AddGuide');
}

export function validateModels(options: { dir: string; builtinDir?: string }): string[] {
  let models: readonly LocalModelDef[];
  try {
    models = loadLocalModelCatalog({
      builtinDir: options.builtinDir ?? options.dir,
      ...(options.builtinDir !== undefined ? { externalDir: options.dir } : {}),
      includeDisabled: true,
    }).models;
  } catch (err) {
    if (err instanceof LocalModelCatalogError) return [err.message];
    throw err;
  }
  const allowed = loadWorkerAllowedNodes();
  const failures: string[] = [];
  for (const model of models) {
    for (const { kind, path } of modelGraphPaths(model)) {
      const fail = (reason: string): void => { failures.push(`${path}: ${reason}`); };
      const text = readFileSync(path, 'utf8');
      const graph = JSON.parse(text) as Graph;
      const isImage = model.outputKind !== 'video';
      const missing = [...new Set(Object.values(graph).map((node) => submissionNodeClass(node.class_type, isImage)))]
        .filter((name) => !allowed.has(name));
      if (missing.length > 0) fail(`node classes outside the worker allowlist: ${missing.sort().join(', ')}`);
      const saveClass = graph[model.saveImageNodeId]?.class_type;
      if (saveClass !== (isImage ? 'SaveImageWebsocket' : 'SaveVideo')) fail('save node has the wrong class');
      const files = kind === 'reference'
        ? [...model.requiredModelFiles, ...(model.referenceRequiredModelFiles ?? [])]
        : model.requiredModelFiles;
      if (!files.every((file) => text.includes(file))) fail('graph does not load every required model file');
      if (model.requiredClipType !== undefined
        && !nodesOf(graph, 'CLIPLoader').every((node) => node.inputs.type === model.requiredClipType)) {
        fail('CLIPLoader type differs from requiredClipType');
      }
      if (text.includes('{{outputScale}}')) checkOutputScale(graph, model, fail);
      switch (model.family) {
        case 'moss': checkMoss(graph, model, fail); break;
        case 'h3image': checkH3Image(graph, text, kind, model, fail); break;
        case 'ideogram': checkIdeogram(graph, kind, model, fail); break;
        case 'video': checkVideo(graph, kind, model, fail); break;
      }
    }
  }
  return failures;
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function main(argv: readonly string[]): number {
  const usage = 'usage: validate-models.ts <dir> [--builtin <dir>]';
  let dir: string | undefined;
  let builtinDir: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--builtin') {
      builtinDir = argv[index + 1];
      index += 1;
      if (builtinDir === undefined) return usageError(usage);
    } else if (arg === undefined || arg.startsWith('-') || dir !== undefined) {
      return usageError(usage);
    } else {
      dir = arg;
    }
  }
  if (dir === undefined || !isDirectory(dir) || (builtinDir !== undefined && !isDirectory(builtinDir))) {
    return usageError(usage);
  }
  const failures = validateModels({ dir, ...(builtinDir !== undefined ? { builtinDir } : {}) });
  for (const failure of failures) console.error(failure);
  if (failures.length > 0) return 1;
  console.log('validate-models: ok');
  return 0;
}

function usageError(usage: string): number {
  console.error(usage);
  return 2;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
