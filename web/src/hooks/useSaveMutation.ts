import { useMutation, type UseMutationResult } from '@tanstack/react-query';
import type { SaveOutcome } from '../api/images';
import { describeError } from '../lib/errorCopy';
import { useAtelierStore } from '../store/atelier';

const FALLBACK = 'Download failed.';

/** Long enough to notice and reach: the file is ready and only needs the tap. */
const READY_TOAST_MS = 12_000;

/**
 * Saving a file and saying how it went. The share sheet confirms itself, and
 * closing it was the reader's own choice, so only a plain download is reported;
 * a file that outlasted the tap that asked for it offers the tap again.
 */
export function useSaveMutation<TVars>(mutationFn: (vars: TVars) => Promise<SaveOutcome>): UseMutationResult<SaveOutcome, Error, TVars> {
  const addToast = useAtelierStore((state) => state.addToast);
  const dismissToast = useAtelierStore((state) => state.dismissToast);
  const report = (outcome: SaveOutcome): void => {
    if (outcome.kind === 'saved') addToast(`Downloaded ${outcome.filename}`);
    if (outcome.kind !== 'waiting') return;
    const toast = addToast(`${outcome.filename} is ready`, 'soft', READY_TOAST_MS, {
      label: 'Save',
      onClick: () => {
        void outcome.share().then((next) => {
          // Closing the share sheet keeps the offer; saving uses it up.
          if (next.kind !== 'dismissed') dismissToast(toast);
          report(next);
        }, fail);
      },
    });
  };
  const fail = (error: unknown): void => { addToast(describeError(error, FALLBACK), 'error'); };
  return useMutation<SaveOutcome, Error, TVars>({ mutationFn, onSuccess: report, onError: fail });
}
