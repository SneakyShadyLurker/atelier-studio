/**
 * Builds the two grain textures of styles/grain.module.css:
 *
 *   dissolve-01..14.png  one-bit alpha masks cut from a blue-noise threshold
 *                        map, each step opaque where the last one was, so a
 *                        layer masked by them in order breaks up into grain
 *   colour-grain.webp    the coloured grain a loading tile shows
 *
 *   bun web/scripts/build-grain-textures.ts <out dir>
 *
 * Needs ImageMagick (`magick`). Deterministic.
 */
const outDir = process.argv[2];
if (!outDir) throw new Error('usage: build-grain-textures.ts <out dir>');
const STEPS = 14;
const SIZE = 64;

function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const next = random(7);

// Void-and-cluster on a torus: every rank lands in the emptiest spot, so any
// threshold of the map is evenly spread grain and the tile has no seams.
const energy = new Float64Array(SIZE * SIZE);
const kernel = new Float64Array(SIZE * SIZE);
for (let y = 0; y < SIZE; y += 1) {
  for (let x = 0; x < SIZE; x += 1) {
    const dx = Math.min(x, SIZE - x); const dy = Math.min(y, SIZE - y);
    kernel[y * SIZE + x] = Math.exp(-(dx * dx + dy * dy) / (2 * 1.9 * 1.9));
  }
}
const rank = new Int32Array(SIZE * SIZE).fill(-1);
for (let n = 0; n < SIZE * SIZE; n += 1) {
  let best = -1; let bestE = Infinity;
  if (n === 0) best = Math.floor(next() * SIZE * SIZE);
  else for (let i = 0; i < SIZE * SIZE; i += 1) { const e = (energy[i] ?? 0) + next() * 1e-6; if (rank[i] === -1 && e < bestE) { bestE = e; best = i; } }
  rank[best] = n;
  const bx = best % SIZE; const by = Math.floor(best / SIZE);
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) energy[y * SIZE + x] = (energy[y * SIZE + x] ?? 0) + (kernel[((y - by + SIZE) % SIZE) * SIZE + ((x - bx + SIZE) % SIZE)] ?? 0);
}

async function png(path: string, size: number, rgba: Uint8Array, args: string[]): Promise<void> {
  const child = Bun.spawn(['magick', '-size', `${String(size)}x${String(size)}`, '-depth', '8', 'rgba:-', ...args, '-strip', path], { stdin: 'pipe', stderr: 'pipe' });
  void child.stdin.write(rgba); await child.stdin.end();
  if (await child.exited !== 0) throw new Error(await new Response(child.stderr).text());
  console.log(path, Bun.file(path).size);
}

for (let step = 1; step <= STEPS; step += 1) {
  const keep = 1 - step / (STEPS + 1);
  const rgba = new Uint8Array(SIZE * SIZE * 4);
  for (let i = 0; i < SIZE * SIZE; i += 1) rgba[i * 4 + 3] = (rank[i] ?? 0) < keep * SIZE * SIZE ? 255 : 0;
  await png(`${outDir}/dissolve-${String(step).padStart(2, '0')}.png`, SIZE, rgba, ['-define', 'png:compression-level=9']);
}

// Coloured grain: the creatures' own dots, loose. Positions come from the same
// blue-noise ranks, so they never clump; hues are those a photograph is made
// of. Drawn at twice the size it is shown at (styles/grain.module.css).
const GRAIN = 256;
const DOTS = 760;
const hues: readonly (readonly [number, number, number])[] = [
  [255, 178, 26], [255, 178, 26], [226, 84, 92], [142, 76, 178], [44, 140, 150], [250, 244, 252], [250, 244, 252], [52, 30, 60],
];
const rgba = new Uint8Array(GRAIN * GRAIN * 4);
const cell = GRAIN / SIZE;
for (let i = 0; i < SIZE * SIZE; i += 1) {
  if ((rank[i] ?? 0) >= DOTS) continue;
  const cx = ((i % SIZE) + next()) * cell; const cy = (Math.floor(i / SIZE) + next()) * cell;
  const radius = 0.9 + next() ** 2 * 2.6;
  const hue = hues[Math.floor(next() * hues.length)] ?? [255, 255, 255];
  for (let y = Math.floor(cy - radius - 1); y <= cy + radius + 1; y += 1) {
    for (let x = Math.floor(cx - radius - 1); x <= cx + radius + 1; x += 1) {
      const cover = Math.min(1, Math.max(0, radius + 0.5 - Math.hypot(x + 0.5 - cx, y + 0.5 - cy)));
      if (cover === 0) continue;
      const at = (((y + GRAIN) % GRAIN) * GRAIN + ((x + GRAIN) % GRAIN)) * 4;
      if (cover * 255 > (rgba[at + 3] ?? 0)) rgba.set([...hue, Math.round(cover * 255)], at);
    }
  }
}
await png(`${outDir}/colour-grain.webp`, GRAIN, rgba, ['-quality', '72', '-define', 'webp:alpha-quality=60', '-define', 'webp:method=6']);
export {};
