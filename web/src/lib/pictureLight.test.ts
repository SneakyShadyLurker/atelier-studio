import { describe, expect, test } from 'bun:test';
import { knownPictureLight, lightOf, readPictureLight } from './pictureLight';

const fill = (...pixels: [number, number, number][]) => new Uint8ClampedArray(pixels.flatMap(([r, g, b]) => [r, g, b, 255]));
const parts = (light: string | null) => /^oklch\(0\.5 (0\.\d+) (\d+)\)$/.exec(light ?? '')?.slice(1).map(Number) ?? [];

describe('picture light', () => {
  test('any picture gives a bounded colour or none', () => {
    let state = 20261225;
    const next = () => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return state % 256; };
    for (let run = 0; run < 400; run += 1) {
      const light = lightOf(fill(...Array.from({ length: 9 }, (): [number, number, number] => [next(), next(), next()])));
      if (light === null) continue;
      const [chroma, hue] = parts(light);
      expect(chroma).toBeGreaterThan(0);
      expect(chroma).toBeLessThanOrEqual(0.17);
      expect(hue).toBeGreaterThanOrEqual(0);
      expect(hue).toBeLessThanOrEqual(360);
    }
  });

  test('a grey or empty picture keeps the neutral shadow', () => {
    expect(lightOf(fill([20, 20, 20], [128, 128, 128], [240, 240, 240]))).toBeNull();
    expect(lightOf(new Uint8ClampedArray(16))).toBeNull();
  });

  test('a red coat in a grey street throws red, a blue wing blue', () => {
    const street: [number, number, number][] = Array.from({ length: 8 }, () => [120, 120, 122]);
    const [, red] = parts(lightOf(fill(...street, [200, 30, 40])));
    expect(red).toBeGreaterThan(5);
    expect(red).toBeLessThan(45);
    const [, blue] = parts(lightOf(fill(...street, [20, 80, 220])));
    expect(blue).toBeGreaterThan(240);
    expect(blue).toBeLessThan(290);
  });

  test('a picture is read once, and one that cannot be read stays neutral', () => {
    const image = document.createElement('img');
    expect(knownPictureLight('unreadable')).toBeUndefined();
    expect(readPictureLight(image, 'unreadable')).toBeNull();
    expect(knownPictureLight('unreadable')).toBeNull();
  });
});
