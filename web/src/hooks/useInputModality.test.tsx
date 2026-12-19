import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { INPUT_MODALITY_ATTRIBUTE, useInputModality } from './useInputModality';

function Lifecycle() {
  useInputModality();
  return <button type="button">Open</button>;
}

function modality(): string | null {
  return document.documentElement.getAttribute(INPUT_MODALITY_ATTRIBUTE);
}

afterEach(() => {
  cleanup();
});

describe('useInputModality', () => {
  test('stamps the last input kind on the root element', () => {
    const view = render(<Lifecycle />);
    expect(modality()).toBeNull();

    fireEvent.pointerDown(view.getByRole('button'));
    expect(modality()).toBe('pointer');

    fireEvent.keyDown(document.body, { key: 'Tab' });
    expect(modality()).toBe('keyboard');

    fireEvent.pointerDown(document.body);
    expect(modality()).toBe('pointer');
  });

  test('a modifier held for a click or a shortcut is not keyboard navigation', () => {
    render(<Lifecycle />);
    fireEvent.pointerDown(document.body);
    for (const key of ['Shift', 'Control', 'Alt', 'Meta']) fireEvent.keyDown(document.body, { key });
    expect(modality()).toBe('pointer');

    fireEvent.keyDown(document.body, { key: 'Enter', metaKey: true });
    expect(modality()).toBe('keyboard');
  });

  test('a handler that stops the event still leaves the stamp', () => {
    const view = render(<Lifecycle />);
    view.getByRole('button').addEventListener('pointerdown', (event) => { event.stopPropagation(); });
    fireEvent.pointerDown(view.getByRole('button'));
    expect(modality()).toBe('pointer');
  });

  test('unmounting removes the stamp', () => {
    const view = render(<Lifecycle />);
    fireEvent.pointerDown(document.body);
    view.unmount();
    expect(modality()).toBeNull();
  });
});
