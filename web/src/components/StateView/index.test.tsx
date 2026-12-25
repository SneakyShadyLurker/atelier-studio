import { afterEach, describe, expect, mock, test } from 'bun:test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ErrorState, LoadingState, StateView } from './index';

afterEach(() => { cleanup(); });

describe('StateView', () => {
  test('a full state shows its creature above heading, body and action', () => {
    const onClick = mock(() => undefined);
    const { container } = render(
      <StateView art="empty-archive" title="Nothing archived" body="Deleted images live here." action={{ label: 'Go back', onClick }} />,
    );

    const art = container.querySelector('[data-grain-art="empty-archive"]');
    expect(art).not.toBeNull();
    expect(art?.getAttribute('aria-hidden')).toBe('true');
    const state = container.firstElementChild;
    expect(state?.firstElementChild).toBe(art);
    expect(screen.getByRole('heading', { name: 'Nothing archived' })).toBeTruthy();
    expect(screen.getByText('Deleted images live here.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  test('error states show the hedgehog and keep their retry', () => {
    const onRetry = mock(() => undefined);
    const { container } = render(<ErrorState message="Couldn’t load history." onRetry={onRetry} />);

    expect(container.querySelector('[data-grain-art="state-error"]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  test('the loading state shows grain gathering: no glyph, no creature', () => {
    const { container } = render(<LoadingState label="Loading history…" />);

    const status = screen.getByRole('status');
    expect(status.textContent).toContain('Loading history…');
    expect(container.querySelector('svg')).toBeNull();
    expect(container.querySelector('[data-grain-art]')).toBeNull();
    // One empty decorative element ahead of the heading, like LazyFallback's.
    const decorative = status.querySelectorAll('[aria-hidden="true"]');
    expect(decorative).toHaveLength(1);
    expect(decorative[0]?.childNodes).toHaveLength(0);
    expect(status.firstElementChild).toBe(decorative[0] ?? null);
  });

  test('a small text-only state shows neither art nor the gathering grain', () => {
    const { container } = render(<StateView title="No unsorted batches." />);

    expect(container.querySelector('[aria-hidden="true"]')).toBeNull();
  });
});
