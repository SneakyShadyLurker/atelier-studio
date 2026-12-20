import { IdeogramPlanSchema, MAX_PROMPT_CHARS, type IdeogramOptions, type IdeogramPlan, type Ratio } from '@atelier/shared';
import { IDEOGRAM_ENHANCE_SYSTEM_PROMPT } from './enhanceSystemPrompt';
import { standaloneCaption } from './ideogramCaption';
import { parseModelJsonObject } from './lenientJson';
import { foregroundCount } from './mossScene';

export const IDEOGRAM_PLAN_REPAIR = 'Rebuild the complete plan from the original brief. Every item must have a valid [left,top,right,bottom] bbox. Only character items have subjectId. Objects including instruments have no subjectId. Only text items have text. Keep every person, requested label and view.';

const profiles = {
  auto: '',
  smartphone: 'Natural phone exposure and perspective, ordinary handheld framing, broad focus.',
  candid: 'Unposed timing, natural gestures and incidental surroundings.',
  amateur: 'Informal snapshot with slightly imperfect framing, plausible camera placement and available light.',
  documentary: 'Observational framing, restrained colour and readable environmental context.',
  editorial: 'Deliberate composition, controlled light and distinct material response.',
  studio: 'Intentional studio lighting, controlled backdrop and subject separation.',
  film: 'Analog capture with period-appropriate optics, film response and restrained grain.',
};

export function ideogramDirection(ratio: Ratio, options: IdeogramOptions): string {
  const profile = profiles[options.profile ?? 'auto'];
  const roles = options.roles?.map((role, i) => role === 'auto' ? '' : 'Use image ' + String(i + 1) + ' for ' + role + '.').filter(Boolean) ?? [];
  return [
    'Plan within the chosen ' + ratio + ' canvas. Keep the ratio out of the caption.',
    profile && 'For photographs only, unless the brief says otherwise: ' + profile,
    options.referenceMode === 'compose' && 'Build one new photograph or artwork from the assigned references. Preserve only requested contributions. Reconcile perspective, depth and lighting throughout the new scene.',
    ...roles,
  ].filter(Boolean).join('\n');
}

// Keep the creative constraints shared with manual Enhance. Only the planner
// uses this intermediate shape. The compiler owns native field ordering.
export function ideogramPlanner(ratio: Ratio, options: IdeogramOptions, diptych: boolean): string {
  const rules = IDEOGRAM_ENHANCE_SYSTEM_PROMPT
    .replace(/Caption format\.[\s\S]*?Writing elements:/, 'Writing elements:')
    .replace('because the caption carries no coordinates.', 'except that the editor supplies frame placement from the box. Do not duplicate frame positions in descriptions.');
  return rules + '\n' + ideogramDirection(ratio, options) + `
Plan first. For photographs set "medium" to "photograph" and put the capture method in "treatment". Output this editable JSON brief instead of the renderer caption. Use exactly this shape:
{"background":"room shell, ground and distant scenery","aesthetics":"mood and composition","lighting":"source, direction, softness, reflected light","medium":"photograph","treatment":"camera height, distance, perspective, focus or requested art style","scene":{"version":1,"canvas":"single","summary":"short overall image description","subjects":[{"id":"a","description":"one stable identity including build, hair and outfit"}],"items":[{"label":"character","subjectId":"a","caption":"pose, gaze, expression, hands, physical interactions","bbox":[100,40,470,940]},{"label":"object","caption":"one distinct object","bbox":[500,620,740,800]},{"label":"text","text":"exact requested text","caption":"typography and placement","bbox":[100,20,800,90]}]}}
Use only the requested subjects and text. One identity per person, one character item per appearance. Use [] for no people. Each item's caption must be self-contained once prefixed by its identity. Put no absolute frame positions into captions, the editor derives them. Order farthest to nearest. Background holds ground and environmental surfaces, never a separate floor box. For non-photographs use the requested medium and art treatment.
Plan a single frozen instant. Size each box in [left,top,right,bottom] integer coordinates from 0 to 1000, relative to the chosen canvas. Allow natural space for gestures, depth, camera distance and headroom. Keep separate figures distinct. Overlap where the action requires contact. Identify each hand's owner and point of contact. Describe a shared object only once and relate both gestures to that same object. Include scene depth and modest environmental detail without inventing people, lettering or story changes.
Prioritize all user details, then interaction and camera, then secondary scenery. Keep repeated identities compact. Avoid unnecessary repetition. ` + (diptych
    ? 'Use multi_panel. Two equal side-by-side panels. Give each identity one appearance per half, front on left, rear on right, same pose, outfit and lighting. Keep each box in its panel.'
    : 'Use single for a single scene, multi_panel for panels, collage for a collage.');
}

export function validViews(plan: IdeogramPlan): boolean {
  const { scene } = plan;
  return scene.canvas === 'multi_panel' && scene.subjects.length > 0 && scene.subjects.every(({ id }) => {
    const views = scene.items.filter((item) => item.subjectId === id);
    return views.length === 2 && views.some(({ bbox }) => bbox[2] <= 500) && views.some(({ bbox }) => bbox[0] >= 500);
  });
}

export function ideogramRequirements(prompt: string) {
  // Keys and values inside a pasted caption are not on-image lettering.
  const source = prompt.replace(/\{[\s\S]*\}/u, '');
  // A group declaration often precedes a sentence per person. Do not lose
  // the lower bound just because a later sentence mentions someone again.
  const count = foregroundCount([source]) ?? foregroundCount(source.split(/[.!?\n]+/u));
  // An inch mark after a digit cannot open a label. A label can end in a digit.
  const lettering = Array.from(source.matchAll(/(?<!\d)"([^"]+)"|“([^”]+)”/gu), (match) => match[1] ?? match[2] ?? '');
  return { count, lettering };
}

export function parseIdeogramPlan(answer: string, prompt: string, diptych: boolean): IdeogramPlan | undefined {
  const plan = IdeogramPlanSchema.safeParse(parseModelJsonObject(answer)).data;
  if (!plan || (diptych && !validViews(plan))) return;
  const { count, lettering } = ideogramRequirements(prompt);
  if (plan.scene.canvas === 'single' && plan.scene.items.filter((item) => item.subjectId).length !== plan.scene.subjects.length) return;
  // The recognizer does not know every role or name ("two women and a barista").
  if (count && plan.scene.subjects.length < count.count) return;
  for (const text of lettering) {
    if (!plan.scene.items.some((item) => item.text?.includes(text))) return;
  }
  return plan;
}

export function compileIdeogramPlan(plan: IdeogramPlan, boxes: boolean, diptych: boolean): string {
  const { scene, background, aesthetics, lighting, medium, treatment } = plan;
  const capture = medium.trim();
  const photograph = /\bphoto(?:graph|graphy)?$/i.test(capture);
  const photo = /^photo(?:graph|graphy)?$/i.test(capture) ? treatment : capture + '. ' + treatment;
  const identities = new Map(scene.subjects.map(({ id, description }) => [id, description]));
  const elements = scene.items.map(({ label, caption, bbox, subjectId, text }) => {
    const [left, top, right, bottom] = bbox;
    const x = (left + right) / 2;
    const y = (top + bottom) / 2;
    // A sign or prop belongs to its panel too. Only a region spanning the
    // seam needs a position relative to the entire canvas.
    const inPanel = diptych && (right <= 500 || left >= 500);
    const view = !inPanel ? '' : subjectId
      ? (x < 500 ? 'Left panel, front view.' : 'Right panel, rear view.')
      : (x < 500 ? 'Left panel.' : 'Right panel.');
    const localX = inPanel ? (x % 500) * 2 : x;
    const side = localX < 385 ? 'left' : localX > 615 ? 'right' : 'centre';
    const height = y < 333 ? 'upper ' : y > 667 ? 'lower ' : '';
    const position = inPanel && subjectId && identities.size === 1 ? '' : 'In the ' + height + side + (inPanel ? ' of this panel.' : ' of the frame.');
    const desc = [subjectId && identities.get(subjectId), caption, view, position].filter(Boolean).join(' ');
    return {
      type: label === 'text' ? 'text' : 'obj',
      ...(boxes ? { bbox: [top, left, bottom, right] } : {}),
      ...(text ? { text } : {}),
      desc,
    };
  });
  return JSON.stringify({
    high_level_description: scene.summary,
    style_description: photograph ? { aesthetics, lighting, photo, medium: 'photograph' }
      : { aesthetics, lighting, medium, art_style: treatment },
    compositional_deconstruction: { background, elements },
  });
}

export function compatibleIdeogramOptions(options: IdeogramOptions, refs: number): boolean {
  if (options.roles && options.roles.length !== refs) return false;
  if (refs ? options.plan || options.boxes || options.mode === 'diptych' || options.mode === 'layout'
    : options.referenceMode || options.roles?.length) return false;
  if (options.caption && !standaloneCaption(options.caption, refs)) return false;
  if (options.plan && (options.mode === 'diptych' && !validViews(options.plan)
    || compileIdeogramPlan(options.plan, !!options.boxes, options.mode === 'diptych').length > MAX_PROMPT_CHARS)) return false;
  return true;
}

// Qwen tokenization varies by language. Estimate the minified input including
// punctuation and repeated identities. This warning must never truncate text.
export function ideogramTokens(text: string): number {
  let total = 16;
  for (const part of text.match(/[A-Za-z]+|\d{1,3}|[^\s]/gu) ?? []) {
    total += /^[A-Za-z]/.test(part) ? Math.ceil(part.length / 4) : part.charCodeAt(0) <= 127 ? 1 : 2;
  }
  return total;
}
