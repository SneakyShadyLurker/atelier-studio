/** One triangle that covers the view. */
export const VERTEX = `#version 300 es
void main() {
  gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0);
}`;

/**
 * Silk over a picture that does not exist yet: a sheet folded by a few slow,
 * broad waves, a light behind it that rises with the sampler's progress, and at
 * the end the sheet drawn off along its own folds. Output is premultiplied.
 */
export const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uPixels;    // drawn size
uniform vec2 uSize;      // size on the page, CSS px
uniform vec2 uOrigin;    // where this window lies on the batch's sheet, CSS px
uniform float uUnit;     // CSS px of one unit of cloth
uniform float uClock;    // seconds this sheet has been moving
uniform float uSeed;
uniform float uWake;     // 0 at rest, 1 being made
uniform float uDevelop;  // sampler progress
uniform float uSheer;    // 1 shows a preview through it: only the sheen is left
uniform float uOpen;     // 0 covers, 1 is gone
uniform vec3 uShade, uCloth, uSheen, uRose, uAmber, uGlow;
out vec4 outColor;

mat2 turn(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

float cloth(vec2 p, float t) {
  vec2 q = p;
  q += 0.34 * sin(q.yx * vec2(1.7, 1.3) + vec2(t * 0.21, -t * 0.17) + uSeed);
  q += 0.24 * sin(q.yx * vec2(2.9, 2.3) + vec2(-t * 0.16, t * 0.23) + uSeed * 1.7);
  q += 0.10 * sin(q.yx * vec2(5.1, 4.3) + vec2(t * 0.19, t * 0.13) + uSeed * 2.3);
  float a = sin(q.x * 3.7 + 0.8 * sin(q.y * 1.3 + t * 0.11));
  float b = sin(q.x * 7.1 - q.y * 1.9 + a * 1.4 - t * 0.14);
  return a * 0.62 + b * 0.22 + 0.10 * sin(q.x * 11.0 + q.y * 2.6 + b * 1.2 + t * 0.1);
}

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uPixels.y - gl_FragCoord.y) / uPixels * uSize;
  vec2 p = (px - 0.5 * uSize) / uUnit;
  float t = uClock * 1.35;
  vec2 dir = normalize(vec2(0.86, -0.5));

  // The fold under this pixel. While it is drawn off, the sheet travels.
  vec2 s = turn(-0.55 + 0.25 * sin(uSeed * 3.1)) * ((px + uOrigin) / uUnit - dir * uOpen * uOpen * 0.55);
  float e = 0.012;
  float h = cloth(s, t);
  vec2 g = vec2(cloth(s + vec2(e, 0.0), t) - h, cloth(s + vec2(0.0, e), t) - h) / e;
  vec3 n = normalize(vec3(-g * 0.34, 1.0));
  vec3 l = normalize(vec3(0.55 * sin(t * 0.09 + uSeed), 0.62, 0.62));
  float diff = clamp(dot(n, l), 0.0, 1.0);
  float r = clamp(reflect(-l, n).z, 0.0, 1.0);
  float satin = pow(r, 7.0);
  float gleam = pow(r, 34.0);
  float rim = pow(1.0 - n.z, 1.6);
  float lively = mix(0.4, 1.0, uWake);

  // The light that waits behind it. Folds lie double and stay dark; thin cloth
  // lets it through.
  float side = min(uSize.x, uSize.y) / uUnit;
  vec2 c = vec2(0.20 * sin(t * 0.13 + uSeed * 2.0), 0.16 * cos(t * 0.11 + uSeed)) * side;
  float reach = mix(0.40, 0.78, uDevelop) * side;
  float lamp = exp(-dot(p - c, p - c) / (reach * reach));
  float breath = 0.92 + 0.08 * sin(t * 0.8 + uSeed);
  float thin = 0.22 + 0.78 * smoothstep(0.20, 0.98, diff);
  float back = lamp * mix(0.34, 1.0, uDevelop) * breath * uWake * thin;

  vec3 col = mix(uShade, uCloth, smoothstep(0.12, 0.98, diff));
  col = mix(col, uRose, rim * 0.5 * lively);
  vec3 lit = mix(uRose, uAmber, smoothstep(0.10, 0.52, back));
  lit = mix(lit, uGlow, smoothstep(0.45, 0.95, back));
  col = mix(col, lit, smoothstep(0.0, 0.80, back) * 0.92);
  col += uSheen * (satin * 0.16 + gleam * 0.20) * lively;

  float alpha = mix(1.0, clamp(satin * 0.30 + gleam * 0.35 + rim * 0.20, 0.0, 0.7), uSheer);

  // Drawn off corner to corner, its hem following the folds and catching light.
  float along = dot((px - 0.5 * uSize) / length(uSize), dir) + h * 0.10;
  float edge = mix(-0.70, 0.92, uOpen);
  float left = smoothstep(edge - 0.32, edge + 0.10, along);
  col += uAmber * left * (1.0 - left) * step(0.0001, uOpen);
  alpha *= left;

  // Wide soft gradients band in 8 bits.
  col += (hash(px + fract(t)) - 0.5) / 160.0;
  outColor = vec4(clamp(col, 0.0, 1.0) * alpha, alpha);
}`;
