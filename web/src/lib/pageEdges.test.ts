import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { edgeColors, parseColor, refreshPageEdges, retainPageDock, retainPageEdge, type EdgeLayer } from './pageEdges';

const root = document.documentElement;
const TOKENS = {
  '--bg': '#eae7ee',
  '--bg-elev': '#fbf9fc',
  '--scrim': 'rgba(28,16,33,0.42)',
  '--scrim-soft': 'rgba(28,16,33,0.3)',
  '--scrim-tile': 'rgba(28,16,33,0.55)',
  '--scrim-strong': 'rgba(28,16,33,0.86)',
} as const;

const strip = () => document.querySelector<HTMLElement>('.pageEdge[data-edge="bottom"]');

function asIphone(standalone = false): void {
  spyOn(CSS, 'supports').mockImplementation((name: string) => name === '-webkit-touch-callout');
  spyOn(window, 'matchMedia').mockImplementation((query) => ({ matches: standalone && query.includes('standalone') }) as MediaQueryList);
}

let releases: (() => void)[] = [];
const retain = (layer: EdgeLayer) => {
  const edge = retainPageEdge(layer);
  releases.push(edge.release);
  return edge;
};

beforeEach(() => {
  for (const [name, value] of Object.entries(TOKENS)) root.style.setProperty(name, value);
});

afterEach(() => {
  for (const release of releases) release();
  releases = [];
  mock.restore();
  for (const name of Object.keys(TOKENS)) root.style.removeProperty(name);
});

describe('parseColor', () => {
  test('reads the tokens as written and as the build rewrites them', () => {
    expect(parseColor('#eae7ee')).toEqual([234, 231, 238, 1]);
    expect(parseColor(' rgba(28,16,33,0.42) ')).toEqual([28, 16, 33, 0.42]);
    // The production CSS minifier: rgba(28,16,33,0.42) becomes #1c10216b.
    const minified = parseColor('#1c10216b');
    expect(minified?.slice(0, 3)).toEqual([28, 16, 33]);
    expect(minified?.[3]).toBeCloseTo(0.42, 2);
    expect(parseColor('#fff')).toEqual([255, 255, 255, 1]);
  });

  test('refuses what it cannot composite', () => {
    expect(parseColor('')).toBeNull();
    expect(parseColor('color-mix(in oklab, red, blue)')).toBeNull();
    expect(parseColor('#12345')).toBeNull();
  });
});

describe('edgeColors', () => {
  const ground = {
    page: [200, 200, 200, 1],
    surface: [250, 250, 250, 1],
    scrims: { '--scrim': [0, 0, 0, 0.5], '--scrim-soft': [0, 0, 0, 0.2], '--scrim-tile': [0, 0, 0, 0.5], '--scrim-strong': [0, 0, 0, 0.9] },
  } as const;

  test('dims both edges through every scrim, from the Composer up at the bottom', () => {
    expect(edgeColors([{ scrim: '--scrim-tile' }], { ...ground, docked: true })).toEqual({ top: 'rgb(100 100 100)', bottom: 'rgb(125 125 125)' });
    expect(edgeColors([{ scrim: '--scrim-tile' }], { ...ground, docked: false }).bottom).toBe('rgb(100 100 100)');
  });

  test('a sheet stands on the bottom edge above its own scrim, and a later scrim dims it', () => {
    const composer: EdgeLayer = { scrim: '--scrim-soft', sheet: true };
    expect(edgeColors([composer], { ...ground, docked: true })).toEqual({ top: 'rgb(160 160 160)', bottom: 'rgb(250 250 250)' });
    expect(edgeColors([composer, { scrim: '--scrim' }], { ...ground, docked: true })).toEqual({ top: 'rgb(80 80 80)', bottom: 'rgb(125 125 125)' });
  });
});

describe('the page edges on an iPhone', () => {
  test('a layer dims the status bar and the toolbar, and both come back', () => {
    asIphone();
    const undock = retainPageDock();
    releases.push(undock);
    expect(strip()?.style.background).toBe('rgb(251 249 252)');
    const edge = retain({ scrim: '--scrim-strong' });
    expect(root.style.getPropertyValue('--page-edge')).toBe('rgb(57 46 62)');
    expect(strip()?.style.background).toBe('rgb(59 49 64)');
    edge.release();
    expect(root.style.getPropertyValue('--page-edge')).toBe('');
    expect(strip()?.style.background).toBe('rgb(251 249 252)');
    undock();
    expect(strip()).toBeNull();
  });

  test('a new bottom colour is a new element: Safari keeps the old one otherwise', () => {
    asIphone();
    releases.push(retainPageDock());
    const before = strip();
    retain({ scrim: '--scrim-tile' });
    expect(strip()).not.toBe(before);
    expect(document.querySelectorAll('.pageEdge[data-edge="bottom"]')).toHaveLength(1);
  });

  test('says when a dialog has to wait for a frame, and only then', () => {
    asIphone();
    expect(retain({ scrim: '--scrim', sheet: true }).settles).toBe(true);
  });

  test('releasing twice releases once', () => {
    asIphone();
    const first = retain({ scrim: '--scrim' });
    retain({ scrim: '--scrim-soft' });
    first.release();
    first.release();
    const soft = edgeColors([{ scrim: '--scrim-soft' }], {
      page: [234, 231, 238, 1], surface: [251, 249, 252, 1], docked: false,
      scrims: { '--scrim': [28, 16, 33, 0.42], '--scrim-soft': [28, 16, 33, 0.3], '--scrim-tile': [28, 16, 33, 0.55], '--scrim-strong': [28, 16, 33, 0.86] },
    });
    expect(root.style.getPropertyValue('--page-edge')).toBe(soft.top);
  });

  test('a Home Screen app has no toolbar to colour', () => {
    asIphone(true);
    releases.push(retainPageDock());
    retain({ scrim: '--scrim' });
    expect(strip()).toBeNull();
    expect(root.style.getPropertyValue('--page-edge')).not.toBe('');
  });

  test('a theme change recolours what is open', () => {
    asIphone();
    retain({ scrim: '--scrim' });
    const light = root.style.getPropertyValue('--page-edge');
    root.style.setProperty('--bg', '#1a131e');
    refreshPageEdges();
    expect(root.style.getPropertyValue('--page-edge')).not.toBe(light);
  });
});

test('elsewhere nothing is added to the page and no dialog waits', () => {
  spyOn(CSS, 'supports').mockImplementation(() => false);
  releases.push(retainPageDock());
  expect(retain({ scrim: '--scrim', sheet: true }).settles).toBe(false);
  expect(document.querySelector('.pageEdge')).toBeNull();
});
