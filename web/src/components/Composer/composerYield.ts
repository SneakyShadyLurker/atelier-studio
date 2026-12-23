/**
 * The feed asks the desktop Composer to yield the viewport (minimize) when the
 * reader scrolls it. The Composer owns every reason not to (pointer over it,
 * an owned popover, an upload, IME, a forced-open error), so the feed only
 * asks; the mounted Composer registers the handler that decides.
 */
// A sidebar press is an outside press, not a reader scroll. Pass it through
// so the Composer can keep a draft open and apply its usual press guards.
// Deliberate strip navigation works even if the pointer has never left
// the Composer. It still respects composition, uploads and open panels.
export type YieldRequest = MouseEvent | 'strip';
type YieldHandler = (request?: YieldRequest) => void;

let handler: YieldHandler | null = null;

export function registerComposerYield(next: YieldHandler): () => void {
  handler = next;
  return () => {
    if (handler === next) handler = null;
  };
}

export function requestComposerYield(request?: YieldRequest): void {
  handler?.(request);
}
