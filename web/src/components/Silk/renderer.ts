import { FRAGMENT, VERTEX } from './shader';

const NUMBERS = ['uUnit', 'uClock', 'uSeed', 'uWake', 'uDevelop', 'uSheer', 'uOpen'] as const;
const PAIRS = ['uPixels', 'uSize', 'uOrigin'] as const;
/** Each colour is a token of the same name in styles/tokens.css. */
const COLOURS = { uShade: '--silk-shade', uCloth: '--silk-cloth', uSheen: '--silk-sheen', uRose: '--silk-rose', uAmber: '--silk-amber', uGlow: '--silk-glow' } as const;

type NumberUniform = (typeof NUMBERS)[number];
type PairUniform = (typeof PAIRS)[number];
export type SilkFrame = Record<NumberUniform, number> & Record<PairUniform, readonly [number, number]>;

export interface SilkRenderer {
  /** Draws one frame into `target`, whose pixel size is `frame.uPixels`. */
  draw: (target: CanvasRenderingContext2D, frame: SilkFrame) => void;
  /** Reads the colours of the current theme again. */
  readColours: () => void;
  readonly lost: boolean;
}

function hexToRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.trim().slice(1), 16);
  return Number.isNaN(value) ? [0, 0, 0] : [(value >> 16 & 255) / 255, (value >> 8 & 255) / 255, (value & 255) / 255];
}

/**
 * One WebGL context for every tile: a page may hold only a few, and a feed can
 * show more tiles than that. Each frame is drawn here and copied to its tile.
 */
export function createSilkRenderer(): SilkRenderer | null {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [kind, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(kind);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true) return null;
  gl.useProgram(program);
  const at = (name: string) => gl.getUniformLocation(program, name);
  const numbers = NUMBERS.map((name) => [name, at(name)] as const);
  const pairs = PAIRS.map((name) => [name, at(name)] as const);
  const colours = Object.entries(COLOURS).map(([name, token]) => [token, at(name)] as const);

  const readColours = () => {
    const style = getComputedStyle(document.documentElement);
    for (const [token, place] of colours) gl.uniform3fv(place, hexToRgb(style.getPropertyValue(token)));
  };
  readColours();

  return {
    readColours,
    get lost() { return gl.isContextLost(); },
    draw: (target, frame) => {
      const [width, height] = frame.uPixels;
      if (canvas.width < width) canvas.width = width;
      if (canvas.height < height) canvas.height = height;
      gl.viewport(0, 0, width, height);
      for (const [name, place] of numbers) gl.uniform1f(place, frame[name]);
      for (const [name, place] of pairs) gl.uniform2f(place, frame[name][0], frame[name][1]);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      target.clearRect(0, 0, width, height);
      // The view starts at the bottom left of a canvas sized for the largest tile.
      target.drawImage(canvas, 0, canvas.height - height, width, height, 0, 0, width, height);
    },
  };
}
