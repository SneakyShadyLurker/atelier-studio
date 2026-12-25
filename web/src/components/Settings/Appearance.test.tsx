import { afterEach, describe, expect, mock, test } from 'bun:test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Appearance from './Appearance';

afterEach(cleanup);

describe('Appearance', () => {
  test('offers System, Light and Dark, marks the one in use and reports a choice', () => {
    const onMode = mock();
    render(<Appearance mode="system" onMode={onMode} />);
    const theme = screen.getByRole('radiogroup', { name: 'Theme' });
    expect([...theme.querySelectorAll('label')].map((label) => label.textContent)).toEqual(['System', 'Light', 'Dark']);
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'System' }).checked).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(onMode).toHaveBeenCalledWith('dark');
  });

  // The previews show both themes at once, so they carry their own copies of
  // four token values instead of reading the live ones.
  test('the previews use the colours of tokens.css', () => {
    const css = readFileSync(resolve(import.meta.dir, 'Appearance.module.css'), 'utf8');
    const tokens = readFileSync(resolve(import.meta.dir, '../../styles/tokens.css'), 'utf8');
    const block = (source: string, head: string) => {
      const start = source.indexOf(head);
      expect(start, head).toBeGreaterThan(-1);
      return source.slice(start, source.indexOf('}', start));
    };
    const value = (source: string, name: string) => new RegExp(`${name}:\\s*(#[0-9a-f]{6})`).exec(source)?.[1];
    for (const [theme, head] of [['light', ':root {'], ['dark', ":root[data-theme='dark'] {"]] as const) {
      const preview = block(css, `.preview[data-preview='${theme}'] {`);
      const live = block(tokens, head);
      expect(value(preview, '--p-ground'), theme).toBe(value(live, '--bg'));
      expect(value(preview, '--p-surface'), theme).toBe(value(live, '--bg-elev'));
      expect(value(preview, '--p-line'), theme).toBe(value(live, '--line-2'));
    }
    expect(css).toContain(`background: ${value(block(tokens, ':root {'), '--glow') ?? 'missing'};`);
  });
});
