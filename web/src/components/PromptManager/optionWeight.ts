import type { CSSProperties } from 'react';

// Low values are common. A quarter power puts the default 1 close to
// book weight and reserves the full 100 to 900 range for relative odds.
// This affects only the display face. Keep the entered value untouched.
export function optionWeight(value: number): number {
  const ratio = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) / 100 : 0;
  return Math.round(100 + 800 * ratio ** 0.25);
}

export function weightStyle(value: number): CSSProperties {
  return { '--option-weight': String(optionWeight(value)) } as CSSProperties;
}
