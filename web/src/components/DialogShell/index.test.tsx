import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { act, cleanup, render } from '@testing-library/react';
import { StrictMode } from 'react';
import { DialogShell } from './index';

/*
 * Focus restore after a native modal closes. happy-dom's showModal() does not
 * move focus, so the platform's dialog focusing step (the first focusable
 * descendant takes focus) is reproduced here; without it the double-invoked
 * layout effect of StrictMode could not capture the wrong element.
 */
const originalShowModal: (this: HTMLDialogElement) => void = Reflect.get(HTMLDialogElement.prototype, 'showModal');

function flushMicrotasks(): Promise<void> {
  return act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

function Harness({ open, restore }: { open: boolean; restore?: (opener: HTMLElement) => () => HTMLElement | null }) {
  return (
    <>
      <div data-testid="feed">
        <button type="button" id="before">before</button>
        {/* The opener lives outside the harness so tests can remove it. */}
        <button type="button" id="after">after</button>
      </div>
      <DialogShell open={open} onCancel={() => undefined} label="Viewer" restoreFocus={restore}>
        <button type="button" id="inside">Close</button>
      </DialogShell>
    </>
  );
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    originalShowModal.call(this);
    this.querySelector<HTMLElement>('button')?.focus();
  };
});

afterEach(() => {
  HTMLDialogElement.prototype.showModal = originalShowModal;
  cleanup();
  document.getElementById('opener')?.remove();
});

function mountOpener(): HTMLButtonElement {
  const opener = document.createElement('button');
  opener.id = 'opener';
  opener.textContent = 'Open image';
  document.body.append(opener);
  opener.focus();
  return opener;
}

describe('DialogShell focus restore', () => {
  test('returns focus to the opener when the dialog closes', async () => {
    const opener = mountOpener();
    const view = render(<Harness open />);
    expect(document.activeElement?.id).toBe('inside');
    view.rerender(<Harness open={false} />);
    await flushMicrotasks();
    expect(document.activeElement === opener).toBe(true);
  });

  test('a re-run layout effect (StrictMode) keeps the original opener', async () => {
    const opener = mountOpener();
    const view = render(<StrictMode><Harness open /></StrictMode>);
    await flushMicrotasks();
    // The simulated unmount must not hand focus out of the open dialog.
    expect(document.activeElement?.id).toBe('inside');
    view.rerender(<StrictMode><Harness open={false} /></StrictMode>);
    await flushMicrotasks();
    expect(document.activeElement === opener).toBe(true);
  });

  test('the owner resolves the target after a real close from what it recorded at open', async () => {
    const opener = mountOpener();
    const recorded: { with: HTMLElement | null } = { with: null };
    let resolved = 0;
    const view = render(
      <StrictMode>
        <Harness
          open
          restore={(from) => {
            recorded.with = from;
            return () => { resolved += 1; return from.isConnected ? from : document.getElementById('after'); };
          }}
        />
      </StrictMode>,
    );
    await flushMicrotasks();
    // StrictMode's re-run did not resolve a target.
    expect(resolved).toBe(0);
    expect(recorded.with === opener).toBe(true);
    opener.remove();
    view.rerender(<StrictMode><Harness open={false} /></StrictMode>);
    await flushMicrotasks();
    expect(resolved).toBe(1);
    expect(document.activeElement?.id).toBe('after');
  });

  test('leaves focus alone when the owner already moved it out of the dialog', async () => {
    mountOpener();
    const view = render(<Harness open />);
    view.rerender(<Harness open={false} />);
    document.getElementById('before')?.focus();
    await flushMicrotasks();
    expect(document.activeElement?.id).toBe('before');
  });
});

describe('DialogShell on an iPhone', () => {
  const root = document.documentElement;
  const tokens = { '--bg': '#eae7ee', '--bg-elev': '#fbf9fc', '--scrim': '#1c10216b', '--scrim-soft': '#1c10214d', '--scrim-tile': '#1c10218c', '--scrim-strong': '#1c1021db' };

  beforeEach(() => {
    for (const [name, value] of Object.entries(tokens)) root.style.setProperty(name, value);
    spyOn(CSS, 'supports').mockImplementation((name: string) => name === '-webkit-touch-callout');
  });

  afterEach(() => {
    cleanup();
    mock.restore();
    for (const name of Object.keys(tokens)) root.style.removeProperty(name);
  });

  const frames = (count: number) => act(async () => {
    for (let index = 0; index < count; index += 1) await new Promise((resolve) => { requestAnimationFrame(resolve); });
  });

  test('colours the edges first, becomes modal a few frames later and keeps the focus its owner placed', async () => {
    render(
      <DialogShell open onCancel={() => undefined} label="Name">
        <button type="button">Close</button>
        <input aria-label="Name" />
      </DialogShell>,
    );
    const dialog = document.querySelector('dialog');
    expect(root.style.getPropertyValue('--page-edge')).not.toBe('');
    expect(dialog?.open).toBe(false);
    dialog?.querySelector('input')?.focus();
    // The platform asks for `autofocus` first; the fake above always takes the button.
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      originalShowModal.call(this);
      (this.querySelector<HTMLElement>('[autofocus]') ?? this.querySelector<HTMLElement>('button'))?.focus();
    };
    await frames(6);
    expect(dialog?.open).toBe(true);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Name');
    expect(document.activeElement?.hasAttribute('autofocus')).toBe(false);
  });

  test('leaves the top layer and gives the edges back as its exit starts, still in place to fade', async () => {
    const shell = (closing: boolean) => <DialogShell open closing={closing} onCancel={() => undefined} label="Name"><button type="button">Close</button></DialogShell>;
    const view = render(shell(false));
    await frames(6);
    const dialog = document.querySelector('dialog');
    expect(dialog?.open).toBe(true);
    view.rerender(shell(true));
    expect(dialog?.open).toBe(false);
    expect(dialog?.isConnected).toBe(true);
    expect(root.style.getPropertyValue('--page-edge')).toBe('');
  });

  test('a dialog closed before its frame never becomes modal', async () => {
    const shown = mock();
    HTMLDialogElement.prototype.showModal = shown;
    const view = render(<DialogShell open onCancel={() => undefined} label="Name"><button type="button">Close</button></DialogShell>);
    view.unmount();
    await frames(6);
    expect(shown).not.toHaveBeenCalled();
    expect(root.style.getPropertyValue('--page-edge')).toBe('');
  });
});
