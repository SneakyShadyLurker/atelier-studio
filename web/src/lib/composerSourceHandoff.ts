import type { ComposerDraft } from '../store/atelier';
import { runWhenReachable } from './focus';

// Single source of truth for the motion-prompt textarea so the grid handoff
// (no focus trap) and the Lightbox handoff (focus-on-unmount) target the same
// element. Keep in lockstep with the Composer motion field's aria-label.
export const MOTION_PROMPT_SELECTOR = 'textarea[aria-label="Motion prompt"]';

// Animate, Edit and Extend hand a tile into the composer after an async fetch
// or upload, from separate hook instances (grid tiles, each batch view, the
// Lightbox). The last source intent wins: starting a newer handoff, or a
// composer-side source change (source upload, source clear, Clear all, a model
// switch), supersedes every handoff still in flight, so a slow earlier one
// cannot land over the newer state.
let generation = 0;
let uploadTicket: number | null = null;

export function sourceUploadPending() {
  return uploadTicket === generation;
}

/** Keep the upload guard across a step to another picture or desk. */
export function beginSourceUpload() {
  const current = beginSourceHandoff();
  uploadTicket = generation;
  return {
    isCurrent: current,
    finish: () => { if (current()) uploadTicket = null; },
  };
}

/** Start a handoff; the returned check is false once a newer intent exists. */
export function beginSourceHandoff(): () => boolean {
  generation += 1;
  const ticket = generation;
  return () => ticket === generation;
}

export function supersedeSourceHandoffs(): void {
  generation += 1;
}

/**
 * Applies a video-source handoff (Animate or Extend) into the composer draft,
 * preserving any motion text the user typed while the handoff was pending,
 * expands the composer, and optionally focuses the motion-prompt textarea.
 */
export function commitVideoSourceHandoff(
  actions: {
    readonly currentDraft: ComposerDraft;
    readonly setDraft: (patch: Partial<ComposerDraft>) => void;
    readonly setComposerExpanded: (expanded: boolean) => void;
  },
  patch: Partial<ComposerDraft>,
  motionAtStart: string | undefined,
  focusMotion?: boolean,
): void {
  const { motionPrompt } = actions.currentDraft;
  actions.setDraft({
    ...patch,
    motionPrompt: motionPrompt === motionAtStart ? undefined : motionPrompt,
  });
  actions.setComposerExpanded(true);
  if (focusMotion) {
    runWhenReachable(() => {
      document.querySelector<HTMLElement>(MOTION_PROMPT_SELECTOR)?.focus();
    });
  }
}
