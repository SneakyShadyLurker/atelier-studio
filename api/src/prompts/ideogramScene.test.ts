import { expect, test } from 'bun:test';
import * as fc from 'fast-check';
import type { IdeogramPlan } from '@atelier/shared';
import { standaloneCaption } from './ideogramCaption';
import { compatibleIdeogramOptions, compileIdeogramPlan, ideogramDirection, ideogramPlanner, ideogramTokens, parseIdeogramPlan } from './ideogramScene';
import { promptNeedsExpansionForModel } from './promptBudget';
import { bypassSnapback } from '../providers/comfyui';

const plan: IdeogramPlan = {
  background: 'A workshop.', lighting: 'Daylight.', aesthetics: 'Candid.', medium: 'photograph', treatment: 'Eye level.',
  scene: { version: 1, canvas: 'multi_panel', summary: 'A diptych.',
    subjects: [{ id: 'a', description: 'Violinist in a green coat.' }],
    items: [
      { label: 'character', caption: 'Holding the bow.', subjectId: 'a', bbox: [25, 30, 475, 970] },
      { label: 'character', caption: 'Right elbow raised.', subjectId: 'a', bbox: [525, 30, 975, 970] },
    ] },
};

test('a shared identity compiles into both native views with strict coordinates and no planner metadata', () => {
  const serialized = compileIdeogramPlan(plan, true, true);
  expect(standaloneCaption(serialized, 0)?.text).toBe(serialized);
  expect(serialized.match(/green coat/g)).toHaveLength(2);
  expect(serialized).toContain('"bbox":[30,25,970,475]');
  expect(serialized).toContain('rear view');
  expect(serialized).not.toContain('subjectId');
  expect(compileIdeogramPlan(plan, false, true)).not.toContain('bbox');
  expect(parseIdeogramPlan(JSON.stringify(plan), 'Two musicians', true)).toBeUndefined();
  expect(parseIdeogramPlan(JSON.stringify(plan), 'Three musicians. A woman in green holds a violin. A man sits at the piano.', true)).toBeUndefined();
  expect(parseIdeogramPlan(JSON.stringify(plan), 'Add "CAFE"', true)).toBeUndefined();
  expect(parseIdeogramPlan(JSON.stringify(plan), serialized + ' Change the coat.', true)).toEqual(plan);
  expect(compatibleIdeogramOptions({ mode: 'diptych', plan }, 1)).toBe(false);
  expect(compatibleIdeogramOptions({ mode: 'diptych', plan }, 0)).toBe(true);
});

test('a headcount is a lower bound when the brief also names other roles', () => {
  const group: IdeogramPlan = { ...plan, scene: {
    ...plan.scene, canvas: 'single',
    subjects: ['Mira', 'Jo', 'Barista'].map((id) => ({ id, description: id })),
    items: ['Mira', 'Jo', 'Barista'].map((subjectId, i) => ({
      label: 'character', subjectId, caption: 'Standing.', bbox: [i * 300, 30, i * 300 + 240, 970],
    })),
  } };
  expect(parseIdeogramPlan(JSON.stringify(group), 'Two women order coffee from a barista.', false)).toEqual(group);
  expect(parseIdeogramPlan(JSON.stringify(group), 'Four friends order coffee.', false)).toBeUndefined();
});

test('height measurements never consume signs or quoted numbers', () => {
  const height = 'A 5\'6" violinist with a 16" case';
  expect(parseIdeogramPlan(JSON.stringify(plan), height, true)).toEqual(plan);
  const sign = 'A 5\'6" violinist under "STAGE 2" and “EXIT”.';
  const labelled = structuredClone(plan);
  for (const text of ['STAGE 2', 'EXIT']) {
    expect(parseIdeogramPlan(JSON.stringify(labelled), sign, true)).toBeUndefined();
    labelled.scene.items.push({ label: 'text', caption: 'White lettering.', text, bbox: [20, 10, 450, 120] });
  }
  expect(parseIdeogramPlan(JSON.stringify(labelled), sign, true)).toEqual(labelled);
});

test('photographic medium variants preserve the camera treatment in the native photo field', () => {
  const compile = (medium: string) => compileIdeogramPlan({ ...plan, medium }, false, true);
  expect(compile(' Photograph ')).toBe(compile('photograph'));
  expect(compile('35mm photograph')).toContain('"photo":"35mm photograph. Eye level.","medium":"photograph"');
  expect(compile('photorealistic painting')).toContain('"medium":"photorealistic painting","art_style":"Eye level."');
  expect(ideogramPlanner('4:5', { mode: 'auto' }, false)).toContain('set "medium" to "photograph"');
});

test('word placement distinguishes people inside each half of a diptych', () => {
  const pair: IdeogramPlan = { ...plan, scene: { ...plan.scene,
    subjects: [...plan.scene.subjects, { id: 'b', description: 'Cellist.' }],
    items: [
      { label: 'character', caption: 'Standing.', subjectId: 'a', bbox: [25, 30, 225, 970] },
      { label: 'character', caption: 'Standing.', subjectId: 'b', bbox: [275, 30, 475, 970] },
      { label: 'character', caption: 'Standing.', subjectId: 'b', bbox: [525, 30, 725, 970] },
      { label: 'character', caption: 'Standing.', subjectId: 'a', bbox: [775, 30, 975, 970] },
    ],
  } };
  const caption = compileIdeogramPlan(pair, false, true);
  expect(caption).toContain('Cellist. Standing. Left panel, front view. In the right of this panel.');
  expect(caption).toContain('Cellist. Standing. Right panel, rear view. In the left of this panel.');
});

test('diptych props and lettering use panel-relative words except across the seam', () => {
  const scene = structuredClone(plan);
  scene.scene.items.push(
    { label: 'object', caption: 'Music stand.', bbox: [360, 500, 480, 950] },
    { label: 'text', caption: 'Sign.', text: 'Hall', bbox: [520, 20, 640, 100] },
    { label: 'object', caption: 'Canopy.', bbox: [20, 10, 980, 200] },
  );
  const caption = compileIdeogramPlan(scene, false, true);
  expect(caption).toContain('Music stand. Left panel. In the lower right of this panel.');
  expect(caption).toContain('Sign. Right panel. In the upper left of this panel.');
  expect(caption).toContain('Canopy. In the upper centre of the frame.');
});

test('each valid editor rectangle round-trips with the native axis order', async () => {
  const axis = fc.tuple(fc.integer({ min: 0, max: 999 }), fc.integer({ min: 1, max: 1000 })).filter(([a,b]) => a < b);
  await fc.assert(fc.property(axis, axis, ([x,right], [y,bottom]) => {
    const scene: IdeogramPlan['scene'] = { ...plan.scene, subjects: [], canvas: 'single',
      items: [{ label: 'text', text: 'Café', caption: 'Lettering.', bbox: [x,y,right,bottom] }] };
    const compiled = compileIdeogramPlan({ ...plan, scene }, true, false);
    expect(compiled).toContain('"bbox":[' + [y,x,bottom,right].join(',') + '],"text":"Café"');
    expect(standaloneCaption(compiled, 0)?.text).toBe(compiled);
  }));
});

test('a standalone caption cannot conceal a user amendment, invalid geometry, a lost subject or a stale reference', () => {
  const source = compileIdeogramPlan(plan, true, true);
  const edit = JSON.stringify({ instruction_caption: { high_level_instruction: 'Copy the coat from image 3.' } });
  for (const prompt of [
    source + ' Add a customer.', 'Add a customer. ' + source, source.replace('[30,25,970,475]', '[-1,0,500,700]'),
    source.replace('[30,25,970,475]', '[970,25,30,475]'), source.replace('"obj"', '"person"'), edit,
  ]) expect(promptNeedsExpansionForModel('ideogram-4-6', prompt)).toBe(true);
  expect(standaloneCaption(edit, 1)).toBeNull();
  expect(standaloneCaption(edit, 3)?.kind).toBe('edit');
  expect(standaloneCaption(source, 1)).toBeNull();
});

test('the writer sees the aspect, profile and ordered reference contributions', () => {
  expect(ideogramPlanner('9:16', { mode: 'auto', profile: 'film' }, false)).toContain('9:16 canvas');
  expect(ideogramDirection('16:9', { mode: 'auto', roles: ['identity','pose'], referenceMode: 'compose' })).toContain('Use image 2 for pose.');
  expect(compatibleIdeogramOptions({ mode: 'auto', roles: ['identity'] }, 2)).toBe(false);
  expect(ideogramTokens('語'.repeat(1500))).toBeGreaterThan(2048);
});

test('bypasses Snapback by class without changing reference latents or model overrides', () => {
  const workflow = {
    restored: { class_type: 'Ideogram46Snapback', inputs: { image: ['decode', 0], reference: ['source', 0] } },
    sink: { class_type: 'SaveImageWebsocket', inputs: { images: ['restored', 0] } },
    latent: { class_type: 'ReferenceMultiLatent', inputs: { positive: ['text', 0] } },
  };
  bypassSnapback(workflow);
  expect(workflow).not.toHaveProperty('restored');
  expect(workflow.sink.inputs.images).toEqual(['decode', 0]);
  expect(workflow.latent.inputs.positive).toEqual(['text', 0]);
});
