import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (file: string) => readFileSync(resolve(import.meta.dir, '../src/styles', file), 'utf8');
const css = read('zoetrope/tokens.css').replace(/\/\*[\s\S]*?\*\//g, '');
const root = ":root[data-ui='zoetrope']";
const blocks = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selectors = '', body = '']) => ({
  selectors: selectors.split(',').map(s => s.trim()),
  values: new Map([...body.matchAll(/--([\w-]+):\s*([^;}]+)/g)].map(([, name = '', value = '']) => [name, value.trim()])),
}));

function room(theme: 'dark' | 'light', inverse: boolean) {
  const match = [root, root + '[data-theme]', root + "[data-theme='" + theme + "']"];
  const tokens = new Map<string, string>();
  // The child inherits resolved root values before applying its own rules,
  // even when a parent selector occurs later in the file.
  for (const suffix of inverse ? ['', ' .zoetropeInverse'] : ['']) {
    for (const block of blocks) {
      if (match.some(s => block.selectors.includes(s + suffix))) {
        for (const [name, value] of block.values) tokens.set(name, value);
      }
    }
  }
  return tokens;
}

// Only explicit neutral sRGB literals are allowed, including in shadows.
// Reject other colour syntaxes instead of silently omitting them from AA.
function neutral(value: string) {
  const rest = value.replace(/#[\da-f]+/gi, hex => {
    if (!/^#([\da-f]{2})\1\1([\da-f]{2})?$/i.test(hex)) return 'invalid';
    return '';
  });
  return rest.replace(/var\(--[\w-]+\)|-?\d+(?:px)?|\bnone\b|\s/g, '') === '';
}

test('the palette is scoped and contains no chroma, including translucent edges and shadows', () => {
  expect(read('global.css')).toContain("@import './zoetrope/tokens.css'");
  for (const { selectors, values } of blocks) {
    if (selectors[0] === '@font-face') continue;
    for (const selector of selectors) expect(selector.startsWith(root)).toBe(true);
    for (const [name, value] of values) {
      if (name === 'sans' || name === 'serif') continue;
      expect(neutral(value), name + ' = ' + value).toBe(true);
    }
  }
  for (const bad of ['#000001', '0 1px #00ff00dd', 'red', 'oklch(90% .1 20)', 'rgb(9 9 10)']) {
    expect(neutral(bad)).toBe(false);
  }
  // An inherited Classic shadow or scrim can reintroduce a hue.
  for (const [, name = '', value = ''] of read('tokens.css').matchAll(/--([\w-]+):\s*([^;}]+)/g)) {
    if (/(?:#[\da-f]+|oklch\(|rgba\()/i.test(value) && !/^(?:glass-on-dark-|shadow-(?:photo|text-on-image))/.test(name)) {
      for (const theme of ['dark', 'light'] as const) expect(room(theme, false).has(name), name).toBe(true);
    }
  }
});

test('both local faces share the Classic Latin range and leave other scripts to system fallback', () => {
  const range = /unicode-range: [^;]+;/.exec(read('tokens.css'))?.[0];
  if (!range) throw new Error('Missing Classic range');
  expect([...css.matchAll(/unicode-range: [^;]+;/g)].map(m => m[0])).toEqual([range, range]);
  for (const [face, weight] of [['Display', '100 900'], ['Text', '300 700']] as const) {
    expect(css).toContain("url('/fonts/Atelier" + face + "-VF.woff2')");
    expect(css).toContain('font-weight: ' + weight + ';');
    expect(readFileSync(resolve(import.meta.dir, '../public/fonts/Atelier' + face + '-VF.woff2')).toString('ascii', 0, 4)).toBe('wOF2');
  }
});

function luminance(tokens: Map<string, string>, name: string, seen = new Set<string>()): number {
  const value = tokens.get(name);
  if (!value || seen.has(name)) throw new Error('Unresolved colour ' + name);
  const alias = /^var\(--([\w-]+)\)$/.exec(value)?.[1];
  if (alias) return luminance(tokens, alias, seen.add(name));
  if (!/^#([\da-f]{2})\1\1$/i.test(value)) throw new Error('Expected opaque grey for ' + name);
  // Identical channels, so the three relative luminance coefficients sum to 1.
  const channel = parseInt(value.slice(1, 3), 16) / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

for (const theme of ['dark', 'light'] as const) {
  test(theme + ' room and its inverse surfaces meet AA', () => {
    const tokens = room(theme, false);
    const opposite = room(theme === 'dark' ? 'light' : 'dark', true);
    expect(opposite).toEqual(tokens);
    expect(tokens.get('bg')).toBe(theme === 'dark' ? '#000000' : '#ffffff');
    function check(front: string, back: string, minimum: number) {
      const a = luminance(tokens, front);
      const b = luminance(tokens, back);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      expect(ratio, front + ' on ' + back).toBeGreaterThanOrEqual(minimum);
    }
    for (const surface of ['bg', 'bg-elev', 'bg-sunk', 'soft', 'danger-soft', 'accent-soft', 'glass-surface']) {
      for (const text of ['ink', 'ink-2', 'ink-3', 'accent', 'accent-hover', 'good', 'danger', 'etch-ink']) {
        check(text, surface, 4.5);
      }
      for (const edge of ['line-control', 'focus-ring']) check(edge, surface, 3);
    }
    for (const fill of ['ink', 'ink-2', 'accent', 'accent-hover', 'danger']) {
      check('bg', fill, 4.5);
      check('good-on-ink', fill, 4.5);
    }
  });
}
