/** One artwork as drawn by web/scripts/build-grain-art.ts, in unit coordinates. */
export interface GrainPicture {
  /** Width over height of the artwork's box. */
  readonly ratio: number;
  readonly count: number;
  /** Position and radius of each grain, as fractions of the box width. */
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly radius: Float32Array;
  /** Palette entries as [r, g, b], and where each one's grains start and end. */
  readonly palette: readonly (readonly [number, number, number])[];
  readonly runs: readonly (readonly [start: number, end: number])[];
}

const HEADER = 10;

/** Reads the packed artwork; the layout is documented in build-grain-art.ts. */
export function decodeGrain(buffer: ArrayBuffer): GrainPicture {
  const view = new DataView(buffer);
  const width = view.getUint16(0, true);
  const height = view.getUint16(2, true);
  const count = view.getUint16(4, true);
  const colours = view.getUint16(6, true);
  const maxRadius = view.getUint16(8, true) / 256;
  const paletteEnd = HEADER + colours * 3;
  const grains = paletteEnd + ((4 - (paletteEnd % 4)) % 4);
  if (width === 0 || height === 0 || buffer.byteLength !== grains + count * 4) throw new Error('Not a grain artwork');
  const palette = Array.from({ length: colours }, (_, index) => {
    const at = HEADER + index * 3;
    return [view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2)] as const;
  });
  const x = new Float32Array(count);
  const y = new Float32Array(count);
  const radius = new Float32Array(count);
  const starts = new Int32Array(colours).fill(-1);
  const ends = new Int32Array(colours);
  for (let index = 0; index < count; index += 1) {
    const packed = view.getUint32(grains + index * 4, true);
    const colour = (packed >>> 4) & 63;
    x[index] = (packed >>> 21) / 2047;
    y[index] = (((packed >>> 10) & 2047) / 2047) * (height / width);
    radius[index] = ((packed & 15) / 15) * (maxRadius / width);
    if (starts[colour] === -1) starts[colour] = index;
    ends[colour] = index + 1;
  }
  return {
    ratio: width / height,
    count,
    x,
    y,
    radius,
    palette,
    runs: palette.map((_, colour) => [Math.max(0, starts[colour] ?? 0), ends[colour] ?? 0] as const),
  };
}
