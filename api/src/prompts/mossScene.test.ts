import { expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { MossPlanSchema } from '@atelier/shared';
import { compileMossPlan, fallbackScene, isSinglePhraseGroup, mossConditioning, mossPlannerInput, mossTokenEstimate, sceneFromAnswer } from './mossScene';
import { mossPromptWantsLayout } from './mossLayout';

const source = 'Two women in the square. On the left is Ada in red. On the right is Bea in blue.';
const pair = {
  arrangement: 'front-back', panels: 2, contact: false,
  regions: [{ label: 'character', ids: [2], position: 'left' }, { label: 'character', ids: [3], position: 'right' }],
};

test('a front/rear view reverses shared identities, preserves their attributes and owns the trigger', () => {
  const plan = sceneFromAnswer(JSON.stringify(pair), source);
  expect(plan?.subjects.map((s) => s.description)).toEqual(['Ada in red.', 'Bea in blue.']);
  expect(plan?.items.map((s) => s.subjectId)).toEqual(['s1', 's2', 's1', 's2']);
  expect(plan?.items[2]?.caption).toContain("viewer's right");
  if (!plan) throw new Error('missing plan');
  const compiled = compileMossPlan(plan, { width: 1888, height: 1056 }, 'photo.\n\n');
  expect(compiled).toContain('"canvas":"multi_panel"');
  expect(compiled).toContain('"caption":"photo.\\n\\nTwo side-by-side');
  expect(compiled).not.toContain('subjectId');
  expect(compiled.match(/Ada|Bea/g)).toEqual(['Ada', 'Bea', 'Bea', 'Ada']);
  expect(plan.items.map((s) => s.subjectId)).toEqual(['s1', 's2', 's1', 's2']);
  expect(mossConditioning('A photograph.', { width: 32, height: 16 }, true, 'token. ')).toBe('token. A photograph.');
  expect(mossConditioning(compileMossPlan(plan, { width: 32, height: 16 }), { width: 32, height: 16 }, true, 'token. ')).toContain('"caption":"token. ');
  expect(fallbackScene(source, true)?.items).toHaveLength(4);
  expect(JSON.parse(mossPlannerInput(source))).toEqual([[1, 'Two women in the square.'], [2, 'On the left is Ada in red.'], [3, 'On the right is Bea in blue.']]);
});

test('shared descriptions drop only validated placement and retain actions, local sides and quoted details', () => {
  for (const [prompt, expected] of [
    ['Two friends. Ada stands on the left wearing a red coat. Ben stands right in blue.',
      ['Ada stands wearing a red coat.', 'Ben stands in blue.']],
    ['Two men. The leftmost man waves. The rightmost man sits.',
      ['The man waves.', 'The man sits.']],
    ['Two friends. On the left of the frame is Ada. Ben at right.',
      ['Ada.', 'Ben.']],
    ['Two friends. Ada holds “On the right” and stands left. Ben sits on the right with a pin on the left lapel.',
      ['Ada holds “On the right” and stands.', 'Ben sits with a pin on the left lapel.']],
  ] as const) {
    const plan = sceneFromAnswer(JSON.stringify(pair), prompt);
    expect(plan?.subjects.map((s) => s.description)).toEqual([...expected]);
    expect(fallbackScene(prompt, true)?.subjects).toEqual(plan?.subjects);
    expect(plan?.items[0]?.caption).toContain("viewer's left");
    expect(plan?.items[2]?.caption).toContain("viewer's right");
  }
});

test('moving an edited box refreshes the generated side in both views without mutating custom captions or the plan', () => {
  const plan = sceneFromAnswer(JSON.stringify(pair), source);
  if (!plan?.items[0] || !plan.items[1] || !plan.items[2]) throw new Error('missing views');
  plan.items[0].bbox = [310, 50, 490, 950];
  plan.items[1].bbox = [10, 50, 190, 950];
  plan.items[2].bbox = [510, 50, 690, 950];
  plan.items[1].caption += ' Custom.';
  const before = structuredClone(plan);
  const result = JSON.parse(compileMossPlan(plan, { width: 1888, height: 1056 })) as { items: { caption: string }[] };
  const captions = result.items.map((item) => item.caption);
  expect(captions).toContain("Ada in red. Left panel, front view facing the camera. On the viewer's right within this panel.");
  expect(captions).toContain("Ada in red. Right panel, rear view, facing away from the camera. On the viewer's left within this panel.");
  expect(captions).toContain('Bea in blue. ' + plan.items[1].caption);
  expect(plan).toEqual(before);
  // Swap the two boxes across the seam. The generated view travels with
  // the panel, even when the editor retained the previous default caption.
  [plan.items[0].bbox, plan.items[2].bbox] = [plan.items[2].bbox, plan.items[0].bbox];
  expect(JSON.parse(compileMossPlan(plan, { width: 1888, height: 1056 }))).toEqual(result);
});

test('rejects duplicate, invented and reassigned ids, missing people and invalid manual plans', () => {
  for (const regions of [[pair.regions[0]], [pair.regions[0], pair.regions[0]], [{ label: 'character', ids: [10] }], [{label:'character',ids:[2],position:'right'},pair.regions[1]]]) {
    expect(sceneFromAnswer(JSON.stringify({ ...pair, regions }), source)).toBeNull();
  }
  const plan = fallbackScene(source, true);
  expect(MossPlanSchema.safeParse({ ...plan, items: [{ ...plan?.items[0], bbox: [0,0,0,5] }] }).success).toBe(false);
  expect(MossPlanSchema.safeParse({ ...plan, subjects: [] }).success).toBe(false);
});

test('joined foreground groups count every member once in single and mirrored scenes', () => {
  for (const [prompt, count] of [
    ['Two women and a man stand in a courtyard. On the left is Ada in red. In the centre is Bea in yellow. On the right is Carl in blue.', 3],
    ['Two women and two men stand in a courtyard. Ada wears red. Bea wears yellow. Carl wears blue. Dan wears grey.', 4],
    ['Two women against a plain background. Ada wears red. Bea wears blue.', 2],
  ] as const) {
    const regions = Array.from({ length: count }, (_, i) => ({ label: 'character', ids: [i + 2] }));
    const scene = { arrangement: 'single', panels: 1, contact: false, regions };
    for (const reverse of [false, true]) {
      const plan = sceneFromAnswer(JSON.stringify(scene), prompt, reverse);
      expect(plan?.subjects).toHaveLength(count);
      expect(plan?.items).toHaveLength(count * (reverse ? 2 : 1));
      expect(sceneFromAnswer(JSON.stringify({ ...scene, regions: regions.slice(1) }), prompt, reverse)).toBeNull();
    }
  }
});

test('a separate foreground subject can join a counted group without changing the minimum', () => {
  const prompt = 'Two women in the courtyard. Ada wears red. Bea wears blue. A man stands at the gate.';
  const regions = [2, 3, 4].map((id) => ({ label: 'character', ids: [id] }));
  const scene = { arrangement: 'single', panels: 1, contact: false, regions };
  expect(sceneFromAnswer(JSON.stringify(scene), prompt)?.subjects).toHaveLength(3);
  expect(sceneFromAnswer(JSON.stringify({ ...scene, regions: regions.slice(0, 1) }), prompt)).toBeNull();
  expect(sceneFromAnswer(JSON.stringify(scene), prompt.replace('A man stands at the gate.', 'Stone paving.'))).toBeNull();
});

test('quoted titles and background groups do not count as foreground people', () => {
  const scene = { arrangement: 'single', panels: 1, contact: false, regions: [{ label: 'character', ids: [1] }] };
  const poster = { ...scene, regions: [...scene.regions, { label: 'text', ids: [2], position: 'top' }] };
  for (const reverse of [false, true]) {
    const title = sceneFromAnswer(JSON.stringify(poster), 'Ada in red. A poster titled “Two Sisters”.', reverse);
    expect(title?.subjects).toHaveLength(1);
    expect(title?.items.find((item) => item.label === 'text')?.text).toBe('Two Sisters');
    const background = sceneFromAnswer(JSON.stringify(scene), 'Ada in red. Two men in the background.', reverse);
    expect(background?.subjects).toEqual([{ id: 's1', description: 'Ada in red.' }]);
    expect(background?.summary).toContain('Two men in the background.');
  }
  expect(isSinglePhraseGroup('A poster titled “Two Sisters”.')).toBe(false);
  expect(isSinglePhraseGroup('Two men in the background.')).toBe(false);
  expect(isSinglePhraseGroup('Two women and a man stand in a courtyard.')).toBe(true);
});

test('placement stays with the subject when clothing and props mention the opposite side', () => {
  const attire = source.replace('Bea in blue.', 'Bea in blue with a pin on the left lapel and a lamp on the left side of the desk.');
  expect(sceneFromAnswer(JSON.stringify(pair), attire)?.subjects[1]?.description).toContain('pin on the left lapel');
  expect(fallbackScene(attire, true)?.items[1]?.caption).toContain("viewer's right");
  const detailOnly = attire.replace('On the right is Bea', 'Bea stands');
  expect(sceneFromAnswer(JSON.stringify(pair), detailOnly)?.items).toHaveLength(4);
  expect(sceneFromAnswer(JSON.stringify(pair), attire.replace('On the right', 'On the left'))).toBeNull();
  for (const prompt of [
    'Two friends. On the left Ada wears red. On the right Ben waves.',
    'Two men. The leftmost man waves. The rightmost man smiles.',
  ]) {
    expect(fallbackScene(prompt, false)?.items).toHaveLength(2);
  }
});

test('top and bottom lettering reserve space only in their own panel', () => {
  const plan = sceneFromAnswer(JSON.stringify({ arrangement: 'columns', panels: 2, contact: false, regions: [
    { label: 'character', ids: [1], panel: 1, framing: 'close' },
    { label: 'text', ids: [2], panel: 1, position: 'top' },
    { label: 'text', ids: [3], panel: 1, position: 'bottom' },
    { label: 'character', ids: [4], panel: 2, framing: 'close' },
  ] }), 'Ada in red. Title "ADA". Footer "1990". Bea in blue.');
  if (!plan) throw new Error('missing plan');
  const [ada, title, footer, bea] = plan.items;
  if (!ada || !title || !footer || !bea) throw new Error('missing boxes');
  expect(ada.bbox[1]).toBeGreaterThan(title.bbox[3]);
  expect(ada.bbox[3]).toBeLessThan(footer.bbox[1]);
  expect([bea.bbox[1], bea.bbox[3]]).toEqual([0, 1000]);
});

test('a person shares the requested half with a title or footer without overlapping it', async () => {
  await fc.assert(fc.property(
    fc.constantFrom('top', 'bottom'),
    fc.constantFrom('full', 'close', 'waist', 'seated'),
    fc.constantFrom('near', 'middle', 'far'),
    (position, framing, depth) => {
      const plan = sceneFromAnswer(JSON.stringify({ arrangement: 'single', panels: 1, contact: false, regions: [
        { label: 'character', ids: [1], position, framing, depth },
        { label: 'text', ids: [2], position },
      ] }), 'A musician. A title reads "SOUND".');
      const person = plan?.items.find((item) => item.subjectId);
      const title = plan?.items.find((item) => item.text === 'SOUND');
      if (!person || !title) throw new Error('missing poster boxes');
      const [, top, , bottom] = person.bbox;
      expect(top).toBeLessThan(bottom);
      if (position === 'top') {
        expect(top).toBeGreaterThan(title.bbox[3]);
        expect(bottom).toBeLessThanOrEqual(500);
      } else {
        expect(top).toBeGreaterThanOrEqual(500);
        expect(bottom).toBeLessThan(title.bbox[1]);
      }
    },
  ));
});

test('lettering keeps horizontal alignment inside its explicit or inferred vertical band', () => {
  const poster = 'Ada in red. At the top, on the left, the masthead reads "VOGUE". Across the bottom in the center, bold white serif lettering reads "AUTUMN".';
  for (const explicit of [true, false]) {
    const plan = sceneFromAnswer(JSON.stringify({ arrangement: 'single', panels: 1, contact: false, regions: [
      { label: 'character', ids: [1], framing: 'close' },
      { label: 'text', ids: [2], position: explicit ? 'top' : undefined },
      { label: 'text', ids: [3], position: explicit ? 'bottom' : 'centre' },
    ] }), poster);
    const title = plan?.items.find((item) => item.text === 'VOGUE');
    const footer = plan?.items.find((item) => item.text === 'AUTUMN');
    const person = plan?.items.find((item) => item.subjectId);
    if (!title || !footer || !person) throw new Error('missing poster boxes');
    expect(title.bbox[2]).toBeLessThanOrEqual(500);
    expect(title.bbox[3]).toBeLessThan(person.bbox[1]);
    expect(footer.bbox[1]).toBeGreaterThan(person.bbox[3]);
    expect(footer.bbox[0] + footer.bbox[2]).toBe(1000);
    expect(footer.caption).toContain('bold white serif lettering');
  }
});

test('only the quoted span supplies lettering and directions inside it do not steer the box', () => {
  const plan = sceneFromAnswer(JSON.stringify({ arrangement: 'single', panels: 1, contact: false, regions: [
    { label: 'text', ids: [1], position: 'top' },
    { label: 'text', ids: [2], position: 'right' },
  ] }), 'Red lettering in red reads "red". Across the bottom, a line reads “At the top, on the left”.');
  const red = plan?.items.find((item) => item.text === 'red');
  const line = plan?.items.find((item) => item.text === 'At the top, on the left');
  if (!red || !line) throw new Error('missing lettering');
  expect(red.caption).toContain('Red lettering in red reads');
  expect(red.caption).not.toContain('"red"');
  expect(line.bbox[0]).toBeGreaterThanOrEqual(500);
  expect(line.bbox[1]).toBeGreaterThan(800);
});

test('multiple subjects and panels are recognized before word-count expansion', () => {
  for (const phrase of ['Three musicians', 'Mina stands left. Clara stands right.', 'A man on the left and a woman on the right', 'Split-screen comparison', 'Two stacked panels', '2 people']) expect(mossPromptWantsLayout(phrase)).toBe(true);
});

test('a stacked triptych has independent text and object regions and supports contact', () => {
  const plan = sceneFromAnswer(JSON.stringify({ arrangement: 'rows', panels: 3, contact: true, regions: [
    { label: 'object', ids: [1], panel: 1 }, { label: 'text', ids: [2], panel: 2 }, { label: 'object', ids: [3], panel: 3 },
  ] }), 'Red ball. A sign reads "B". Green box.');
  expect(plan?.items[0]?.bbox).toEqual([0,0,1000,333]);
  expect(plan?.items[1]?.text).toBe('B');
  expect(plan?.items[2]?.bbox).toEqual([0,667,1000,1000]);
});

test('each person owns two bounded boxes with mirrored rear positions across group sizes', async () => {
  await fc.assert(fc.property(fc.integer({ min: 1, max: 20 }), fc.boolean(), (n, contact) => {
    const people = Array.from({ length:n }, (_, i) => `Person ${i}.`);
    const plan = sceneFromAnswer(JSON.stringify({ ...pair, contact, regions: people.map((_, i) => ({label:'character',ids:[i+1]})) }), people.join(' '));
    if (!plan) throw new Error('invalid plan');
    expect(plan.items.length).toBe(n*2);
    for(let i=0;i<n;i++) {
      const first=plan.items[i], back=plan.items[i+n];
      if (!first || !back) throw new Error('missing region');
      expect(first.subjectId).toBe(back.subjectId);
      expect(first.bbox[2]).toBeLessThanOrEqual(500);
      expect(back.bbox[0]).toBeGreaterThanOrEqual(500);
      expect(Math.abs(first.bbox[0] + back.bbox[2] - 1000)).toBeLessThanOrEqual(1);
    }
  }));
});

test('quoted lines stay together and budget accounts for expanded views', () => {
  const title = 'A sign reads "Come in.\nWe are open!"';
  expect(JSON.parse(mossPlannerInput(title + ' A bicycle.'))).toEqual([[1, title], [2, 'A bicycle.']]);
  const plan = sceneFromAnswer(JSON.stringify({
    arrangement: 'single', panels: 1, contact: false, regions: [{ label: 'text', ids: [1] }],
  }), title);
  expect(plan?.items[0]?.text).toBe('Come in.\nWe are open!');
  const long = source.replace('in red', 'in red ' + '花'.repeat(2200));
  const twoViews = fallbackScene(long, true);
  if (!twoViews) throw new Error('expected two views');
  expect(mossTokenEstimate(long)).toBeLessThan(4096);
  expect(mossTokenEstimate(compileMossPlan(twoViews, { width: 1888, height: 1056 }))).toBeGreaterThan(4096);
});

test('positional still life objects are never fallback people', () => {
  const objects = 'A red bicycle sits on the left. A green mailbox stands on the right.';
  expect(fallbackScene(objects, false)).toBeNull();
  expect(fallbackScene(objects, true)).toBeNull();
  expect(fallbackScene('Two friends in the park. On the left is a bike. On the right is a mailbox.', false)).toBeNull();
});
