import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Every ink on every surface it can sit on, in both themes (WCAG 1.4.3: 4.5:1;
// 1.4.11: 3:1 for a control's own boundary and the focus ring).
const css = readFileSync(resolve(import.meta.dir, '../src/styles/tokens.css'), 'utf8');

function tokens(block: RegExp): Map<string, string> {
  const body = block.exec(css)?.[1] ?? '';
  return new Map([...body.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6});/g)].map((match) => [match[1] ?? '', match[2] ?? '']));
}

const light = tokens(/:root \{([\s\S]*?)\n {2}\}/);
const themes = { light, dark: new Map([...light, ...tokens(/:root\[data-theme='dark'\] \{([\s\S]*?)\n\}/)]) };

/** How much of the pane covers the picture, from the light and the dark value. */
const [lightGlass, darkGlass] = [...css.matchAll(/--glass-surface: color-mix\(in oklab, var\(--bg-elev\) (\d+)%, transparent\);/g)].map((match) => Number(match[1]) / 100);
const glass = { light: lightGlass ?? 0, dark: darkGlass ?? 0 };

/** One colour laid over another at the given strength. */
function over(top: string, bottom: string, strength: number): string {
  const channel = (hex: string, at: number) => Number.parseInt(hex.slice(at, at + 2), 16);
  return `#${[1, 3, 5].map((at) => Math.round(channel(top, at) * strength + channel(bottom, at) * (1 - strength)).toString(16).padStart(2, '0')).join('')}`;
}

function luminance(hex: string): number {
  const channel = (at: number) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
}

describe('palette contrast', () => {
  for (const [theme, palette] of Object.entries(themes)) {
    const colour = (name: string) => {
      const value = palette.get(name);
      if (value === undefined) throw new Error(`${name} is not a hex colour in the ${theme} theme`);
      return value;
    };
    const surfaces = ['--bg', '--bg-elev', '--bg-sunk', '--accent-soft'];

    test(`text reads at 4.5:1 on every surface (${theme})`, () => {
      const failing = ['--ink', '--ink-2', '--ink-3', '--accent', '--danger'].flatMap((ink) => surfaces
        .filter((surface) => contrast(colour(ink), colour(surface)) < 4.5)
        .map((surface) => `${ink} on ${surface}`));
      expect(failing).toEqual([]);
      expect(contrast(colour('--danger'), colour('--danger-soft'))).toBeGreaterThanOrEqual(4.5);
    });

    test(`a control boundary reads at 3:1 on every surface (${theme})`, () => {
      expect(surfaces.filter((surface) => contrast(colour('--line-control'), colour(surface)) < 3)).toEqual([]);
    });

    // The glass pane (Composer, picker) lets the pictures behind it through:
    // the worst one is white behind a dark pane and black behind a light one.
    test(`text and focus read on glass over any picture (${theme})`, () => {
      const pane = over(colour('--bg-elev'), theme === 'dark' ? '#ffffff' : '#000000', glass[theme === 'dark' ? 'dark' : 'light']);
      // A field or chip on the pane adds a few percent of ink.
      const field = over(colour('--ink'), pane, 0.06);
      for (const surface of [pane, field]) {
        for (const ink of ['--ink', '--ink-2', '--ink-3']) expect(contrast(colour(ink), surface), `${ink} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
      // A picker row under the pointer or the focus carries 10%.
      const active = over(colour('--ink'), pane, 0.1);
      for (const ink of ['--ink', '--ink-2']) expect(contrast(colour(ink), active), `${ink} on ${active}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colour('--accent'), pane), 'focus ring').toBeGreaterThanOrEqual(3);
    });

    test(`the grain on a selected tab reads at 3:1 (${theme})`, () => {
      expect(contrast(colour('--accent'), colour('--bg-elev'))).toBeGreaterThanOrEqual(3);
    });

    test(`words on filled controls read at 4.5:1 (${theme})`, () => {
      expect(contrast(colour('--on-glow'), colour('--glow'))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colour('--on-glow'), colour('--glow-hover'))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colour('--bg'), colour('--ink'))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colour('--bg'), colour('--danger'))).toBeGreaterThanOrEqual(4.5);
    });
  }
});
