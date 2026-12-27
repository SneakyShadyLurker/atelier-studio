import { beforeEach, describe, expect, test } from 'bun:test';
import { enhanceSource, initialAtelierState, useAtelierStore } from './atelier';

const store = useAtelierStore.getState;
const type = (prompt: string) => { store().setDraft({ prompt }); };
/** What a finished rewrite does, whatever prompt it was made from. */
const land = (prompt: string) => { store().landEnhance({ prompt }); };
const TEMPLATE = 'a {{var::era}} lighthouse';
const provenance = { templateId: 't1', rollSeed: 7, pins: {} };
const plan = { summary: 's' } as never;

beforeEach(() => { useAtelierStore.setState(initialAtelierState, true); });

describe('Enhance history', () => {
  test('Undo puts back the exact prompt, its provenance and its applied layout', () => {
    store().setDraft({ prompt: TEMPLATE, provenance, modelId: 'ideo', ratio: '1:1' });
    const ideogram = { prompt: TEMPLATE, modelId: 'ideo', ratio: '1:1' as const, references: [], options: { mode: 'layout' as const, plan } };
    store().setDraft({ ideogram });
    store().landEnhance({ prompt: 'REWRITE', ideogram: { ...ideogram, prompt: 'REWRITE', options: { mode: 'diptych' } } });
    expect(store().draft).toMatchObject({ prompt: 'REWRITE', ideogram: { prompt: 'REWRITE', options: { mode: 'diptych' } } });
    expect(store().draft.provenance).toBeUndefined();
    store().undoEnhance();
    expect(store().draft).toMatchObject({ prompt: TEMPLATE, provenance });
    expect(store().draft.ideogram).toBe(ideogram);
    expect(store().draft.enhanced).toBeUndefined();
  });

  test('Undo leaves no layout behind on a prompt that had none', () => {
    store().setDraft({ prompt: 'a fox', modelId: 'ideo', ratio: '1:1' });
    store().landEnhance({ prompt: 'R', ideogram: { prompt: 'R', modelId: 'ideo', ratio: '1:1', references: [], options: { mode: 'diptych', plan } } });
    store().undoEnhance();
    expect(store().draft.ideogram).toBeUndefined();
  });

  test('after a model change Undo brings the text and keeps the composition of the model in use', () => {
    store().setDraft({ prompt: 'a fox', modelId: 'one', ratio: '1:1' });
    store().setDraft({ moss: { prompt: 'a fox', modelId: 'one', ratio: '1:1', options: { mode: 'layout' } } });
    land('R');
    store().setDraft({ modelId: 'two' });
    store().setDraft({ moss: { prompt: 'R', modelId: 'two', ratio: '1:1', options: { mode: 'original' } } });
    store().undoEnhance();
    expect(store().draft).toMatchObject({ prompt: 'a fox', moss: { prompt: 'a fox', modelId: 'two', options: { mode: 'original' } } });
  });

  test('pressing again on an unedited rewrite starts from the person’s prompt, and one Undo returns to it', () => {
    type(TEMPLATE);
    expect(enhanceSource(store().draft)).toBe(store().draft);
    land('first');
    expect(enhanceSource(store().draft).prompt).toBe(TEMPLATE);
    land('second');
    store().undoEnhance();
    expect(store().draft.prompt).toBe(TEMPLATE);
    expect(store().draft.enhanced).toBeUndefined();
  });

  test('an edited rewrite is the person’s text: Enhance takes it, and Undo steps back through both', () => {
    type(TEMPLATE);
    land('first');
    type('first, but red');
    expect(enhanceSource(store().draft).prompt).toBe('first, but red');
    land('second');
    store().undoEnhance();
    expect(store().draft.prompt).toBe('first, but red');
    // Not a rewrite any more: it is the source of the next one itself.
    expect(enhanceSource(store().draft).prompt).toBe('first, but red');
    store().undoEnhance();
    expect(store().draft.prompt).toBe(TEMPLATE);
    store().undoEnhance();
    expect(store().draft.prompt).toBe(TEMPLATE);
  });

  test('a composition chosen on the rewrite counts for the next press', () => {
    store().setDraft({ prompt: 'a fox', modelId: 'm', ratio: '1:1' });
    store().setDraft({ moss: { prompt: 'a fox', modelId: 'm', ratio: '1:1', options: { mode: 'auto' } } });
    land('R');
    expect(enhanceSource(store().draft).moss?.options.mode).toBe('auto');
    store().setDraft({ moss: { prompt: 'R', modelId: 'm', ratio: '1:1', options: { mode: 'layout' } } });
    expect(enhanceSource(store().draft)).toMatchObject({ prompt: 'a fox', moss: { prompt: 'a fox', options: { mode: 'layout' } } });
  });

  test('a layout applied to a rewrite is the person’s work: the next press starts from it and Undo brings it back', () => {
    const canvas = { modelId: 'm', ratio: '1:1' as const };
    const ideogram = (prompt: string, scene: string) => ({ ...canvas, prompt, references: [], options: { mode: 'auto' as const, plan: { scene } as never } });
    store().setDraft({ prompt: 'a fox', ...canvas });
    store().landEnhance({ prompt: 'CAPTION', ideogram: ideogram('CAPTION', 'written') });
    const applied = ideogram('CAPTION', 'edited by hand');
    store().setDraft({ ideogram: applied });
    expect(enhanceSource(store().draft)).toBe(store().draft);
    store().landEnhance({ prompt: 'SECOND', ideogram: ideogram('SECOND', 'written again') });
    store().undoEnhance();
    expect(store().draft.prompt).toBe('CAPTION');
    expect(store().draft.ideogram).toBe(applied);
    store().undoEnhance();
    expect(store().draft.prompt).toBe('a fox');

    const moss = { ...canvas, prompt: 'PROSE', options: { mode: 'layout' as const, plan } };
    land('PROSE');
    store().setDraft({ moss });
    land('PROSE 2');
    store().undoEnhance();
    expect(store().draft.moss).toBe(moss);
  });

  test('editing keeps Undo, an emptied field still has it, and a new prompt typed there ends it', () => {
    type('a fox');
    land('R');
    type('R edited');
    type('');
    expect(store().draft.enhanced).toBeDefined();
    store().undoEnhance();
    expect(store().draft.prompt).toBe('a fox');
    land('R');
    type('');
    type('b');
    expect(store().draft.enhanced).toBeUndefined();
    store().undoEnhance();
    expect(store().draft.prompt).toBe('b');
  });

  // Every mix of up to eight presses and edits: each prompt the person wrote and
  // then enhanced comes back, latest first.
  test('undoing all the way returns through every own prompt', () => {
    for (let length = 0; length <= 8; length += 1) {
      for (let mix = 0; mix < 2 ** length; mix += 1) {
        useAtelierStore.setState(initialAtelierState, true);
        type('start');
        let own: string | null = 'start';
        const replaced: string[] = [];
        for (let step = 0; step < length; step += 1) {
          if ((mix >> step) % 2 === 0) {
            own = `own ${String(step)}`;
            type(own);
          } else {
            if (own !== null) replaced.push(own);
            own = null;
            land(`rewrite ${String(step)}`);
          }
        }
        for (const prompt of replaced.reverse()) {
          store().undoEnhance();
          expect(store().draft.prompt).toBe(prompt);
        }
        expect(store().draft.enhanced).toBeUndefined();
      }
    }
  });
});
