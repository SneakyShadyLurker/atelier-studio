/**
 * Turns a painted master (transparent WebP/PNG) into grain artwork: a few
 * thousand coloured dots placed by weighted centroidal Voronoi stippling.
 *
 *   bun web/scripts/build-grain-art.ts <master> <out.bin> [grains] [drift]
 *
 * `drift` is the side loose grain trails off to, in degrees (0 right, 90 down,
 * 180 left); `none` leaves the outline clean.
 *
 * Needs ImageMagick (`magick`) to decode the master. Deterministic: the same
 * master and grain count give the same file.
 *
 * File layout, little endian (read by components/GrainArt/decode.ts):
 *   u16 width, u16 height   master proportions in grid units
 *   u16 count, u16 colours, u16 radius of step 15 in 1/256 grid units
 *   colours x 3 bytes       sRGB palette
 *   count x u32             x:11 | y:11 | colour:6 | radius:4, sorted by colour
 */
const [master, out, grainsArg, driftArg] = process.argv.slice(2);
if (!master || !out) throw new Error('usage: build-grain-art.ts <master> <out.bin> [grains] [drift]');
const GRAINS = Number(grainsArg ?? 4600);
const COLOURS = 64;
const LONG_SIDE = 640;

// mulberry32: small, seedable, good enough for placement.
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const next = random(20261225);

const decoded = Bun.spawnSync(['magick', master, '-trim', '+repage', '-resize', `${LONG_SIDE}x${LONG_SIDE}`, '-depth', '8', 'rgba:-']);
if (decoded.exitCode !== 0) throw new Error(decoded.stderr.toString());
const size = Bun.spawnSync(['magick', master, '-trim', '+repage', '-resize', `${LONG_SIDE}x${LONG_SIDE}`, '-format', '%w %h', 'info:']).stdout.toString().split(' ').map(Number);
const width = size[0] ?? 0;
const height = size[1] ?? 0;
const pixels = new Uint8Array(decoded.stdout);

const linear = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const encode = (v: number) => { const c = Math.min(1, Math.max(0, v)); return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)); };
function toLab(r: number, g: number, b: number): [number, number, number] {
  const [lr, lg, lb] = [linear(r), linear(g), linear(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromLab(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [encode(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), encode(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), encode(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
}

const lab = new Float32Array(width * height * 3);
const inside = new Float32Array(width * height);
for (let i = 0; i < width * height; i += 1) {
  const alpha = (pixels[i * 4 + 3] ?? 0) / 255;
  inside[i] = alpha > 0.5 ? 1 : 0;
  const [L, a, b] = toLab(pixels[i * 4] ?? 0, pixels[i * 4 + 1] ?? 0, pixels[i * 4 + 2] ?? 0);
  lab[i * 3] = L; lab[i * 3 + 1] = a; lab[i * 3 + 2] = b;
}

// Grain gathers where the picture changes: edges, eyes, feather tips.
const weight = new Float32Array(width * height);
for (let y = 0; y < height; y += 1) {
  for (let x = 0; x < width; x += 1) {
    const i = y * width + x;
    if (inside[i] === 0) continue;
    let change = 0;
    for (const [dx, dy] of [[2, 0], [-2, 0], [0, 2], [0, -2]] as const) {
      const nx = x + dx; const ny = y + dy;
      const j = nx < 0 || ny < 0 || nx >= width || ny >= height ? -1 : ny * width + nx;
      if (j < 0 || inside[j] === 0) { change += 0.16; continue; }
      change += Math.hypot((lab[i * 3] ?? 0) - (lab[j * 3] ?? 0), (lab[i * 3 + 1] ?? 0) - (lab[j * 3 + 1] ?? 0), (lab[i * 3 + 2] ?? 0) - (lab[j * 3 + 2] ?? 0));
    }
    weight[i] = 0.3 + Math.min(2.2, change * 4.2);
  }
}

// Seed proportionally to the weight, then relax.
const total = weight.reduce((sum, w) => sum + w, 0);
const px = new Float32Array(GRAINS); const py = new Float32Array(GRAINS);
{
  const offset = next() * (total / GRAINS); let cursor = 0; let at = 0;
  for (let n = 0; n < GRAINS; n += 1) {
    const target = offset + n * (total / GRAINS);
    while (at < weight.length - 1 && cursor + (weight[at] ?? 0) < target) { cursor += weight[at] ?? 0; at += 1; }
    px[n] = (at % width) + next(); py[n] = Math.floor(at / width) + next();
  }
}
const CELL = 8;
const cols = Math.ceil(width / CELL); const rows = Math.ceil(height / CELL);
const owner = new Int32Array(width * height);
function assign(): void {
  const cells: number[][] = Array.from({ length: cols * rows }, () => []);
  for (let n = 0; n < GRAINS; n += 1) cells[Math.min(rows - 1, Math.max(0, Math.floor((py[n] ?? 0) / CELL))) * cols + Math.min(cols - 1, Math.max(0, Math.floor((px[n] ?? 0) / CELL)))]?.push(n);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (inside[i] === 0) { owner[i] = -1; continue; }
      let best = -1; let bestD = Infinity;
      const cx = Math.floor(x / CELL); const cy = Math.floor(y / CELL);
      for (let ring = 0; ring < 12; ring += 1) {
        if (best >= 0 && (ring - 1) * CELL > Math.sqrt(bestD)) break;
        for (let gy = cy - ring; gy <= cy + ring; gy += 1) {
          for (let gx = cx - ring; gx <= cx + ring; gx += 1) {
            if (Math.max(Math.abs(gy - cy), Math.abs(gx - cx)) !== ring || gx < 0 || gy < 0 || gx >= cols || gy >= rows) continue;
            for (const n of cells[gy * cols + gx] ?? []) {
              const d = ((px[n] ?? 0) - x) ** 2 + ((py[n] ?? 0) - y) ** 2;
              if (d < bestD) { bestD = d; best = n; }
            }
          }
        }
      }
      owner[i] = best;
    }
  }
}
const sum = new Float64Array(GRAINS); const sx = new Float64Array(GRAINS); const sy = new Float64Array(GRAINS);
for (let pass = 0; pass < 28; pass += 1) {
  assign();
  sum.fill(0); sx.fill(0); sy.fill(0);
  for (let i = 0; i < owner.length; i += 1) {
    const n = owner[i] ?? -1; if (n < 0) continue;
    const w = weight[i] ?? 0;
    sum[n] = (sum[n] ?? 0) + w; sx[n] = (sx[n] ?? 0) + w * (i % width); sy[n] = (sy[n] ?? 0) + w * Math.floor(i / width);
  }
  for (let n = 0; n < GRAINS; n += 1) if ((sum[n] ?? 0) > 0) { px[n] = (sx[n] ?? 0) / (sum[n] ?? 1); py[n] = (sy[n] ?? 0) / (sum[n] ?? 1); }
}
assign();

// One colour per grain (its cell's mean) and a radius from its cell's area.
const mean = new Float64Array(GRAINS * 3); const area = new Float64Array(GRAINS);
for (let i = 0; i < owner.length; i += 1) {
  const n = owner[i] ?? -1; if (n < 0) continue;
  area[n] = (area[n] ?? 0) + 1;
  for (let c = 0; c < 3; c += 1) mean[n * 3 + c] = (mean[n * 3 + c] ?? 0) + (lab[i * 3 + c] ?? 0);
}
const alive = [...Array(GRAINS).keys()].filter((n) => (area[n] ?? 0) > 0);
for (const n of alive) for (let c = 0; c < 3; c += 1) mean[n * 3 + c] = ((mean[n * 3 + c] ?? 0) / (area[n] ?? 1)) * (c === 0 ? 1 : 1.12);

const centres = Array.from({ length: COLOURS }, (_, k) => { const n = alive[Math.floor((k + 0.5) * alive.length / COLOURS)] ?? 0; return [mean[n * 3] ?? 0, mean[n * 3 + 1] ?? 0, mean[n * 3 + 2] ?? 0]; });
const colour = new Int32Array(GRAINS);
for (let pass = 0; pass < 40; pass += 1) {
  const acc = centres.map(() => ({ sum: [0, 0, 0] as [number, number, number], count: 0 }));
  for (const n of alive) {
    let best = 0; let bestD = Infinity;
    centres.forEach((centre, k) => { const d = ((centre[0] ?? 0) - (mean[n * 3] ?? 0)) ** 2 + ((centre[1] ?? 0) - (mean[n * 3 + 1] ?? 0)) ** 2 + ((centre[2] ?? 0) - (mean[n * 3 + 2] ?? 0)) ** 2; if (d < bestD) { bestD = d; best = k; } });
    colour[n] = best;
    const slot = acc[best]; if (slot) { slot.sum[0] += mean[n * 3] ?? 0; slot.sum[1] += mean[n * 3 + 1] ?? 0; slot.sum[2] += mean[n * 3 + 2] ?? 0; slot.count += 1; }
  }
  acc.forEach((slot, k) => { if (slot.count > 0) centres[k] = slot.sum.map((value) => value / slot.count); });
}

const radii = alive.map((n) => Math.sqrt((area[n] ?? 0) / Math.PI));
const sorted = [...radii].sort((a, b) => a - b);
const high = sorted[Math.floor(sorted.length * 0.98)] ?? 2;
interface Grain { x: number; y: number; colour: number; step: number }
const grains: Grain[] = alive.map((n, k) => ({
  x: px[n] ?? 0,
  y: py[n] ?? 0,
  colour: colour[n] ?? 0,
  step: Math.min(15, Math.max(1, Math.round((radii[k] ?? 1) / high * 15))),
}));

// Loose grain: copies of outline grains on the drift side, thrown further and
// drawn smaller the further they went. The box grows to hold them.
if (driftArg !== 'none') {
  const angle = (Number(driftArg ?? 180) * Math.PI) / 180;
  const [ux, uy] = [Math.cos(angle), Math.sin(angle)];
  const reach = grains.map((grain) => grain.x * ux + grain.y * uy);
  const far = Math.max(...reach); const near = Math.min(...reach);
  const loose = grains.filter((_, k) => ((reach[k] ?? 0) - near) / (far - near) > 0.45);
  for (let k = 0; k < Math.round(GRAINS * 0.05); k += 1) {
    const from = loose[Math.floor(next() * loose.length)];
    if (!from) break;
    const throwBy = -Math.log(1 - next() * 0.96) * 0.075 * Math.max(width, height);
    const side = (next() - 0.5) * throwBy * 0.9;
    grains.push({ x: from.x + ux * throwBy - uy * side, y: from.y + uy * throwBy + ux * side, colour: from.colour, step: Math.max(2, Math.round(9 * (1 - throwBy / (0.24 * Math.max(width, height))))) });
  }
}
grains.sort((a, b) => a.colour - b.colour);
const left = Math.min(0, ...grains.map((grain) => grain.x)); const top = Math.min(0, ...grains.map((grain) => grain.y));
const boxWidth = Math.ceil(Math.max(width, ...grains.map((grain) => grain.x)) - left); const boxHeight = Math.ceil(Math.max(height, ...grains.map((grain) => grain.y)) - top);

const header = 10 + COLOURS * 3;
const pad = (4 - (header % 4)) % 4;
const buffer = new ArrayBuffer(header + pad + grains.length * 4);
const view = new DataView(buffer);
view.setUint16(0, boxWidth, true); view.setUint16(2, boxHeight, true); view.setUint16(4, grains.length, true); view.setUint16(6, COLOURS, true); view.setUint16(8, Math.round(high * 256), true);
centres.forEach((centre, k) => { fromLab(centre[0] ?? 0, centre[1] ?? 0, centre[2] ?? 0).forEach((v, c) => { view.setUint8(10 + k * 3 + c, v); }); });
grains.forEach((grain, k) => {
  const x = Math.min(2047, Math.max(0, Math.round((grain.x - left) / boxWidth * 2047)));
  const y = Math.min(2047, Math.max(0, Math.round((grain.y - top) / boxHeight * 2047)));
  view.setUint32(header + pad + k * 4, ((x << 21) | (y << 10) | (grain.colour << 4) | grain.step) >>> 0, true);
});
await Bun.write(out, buffer);
export {};
console.log(`${out}: ${String(grains.length)} grains, ${String(boxWidth)}x${String(boxHeight)}, ${String(buffer.byteLength)} bytes`);
