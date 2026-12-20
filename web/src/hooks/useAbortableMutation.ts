import { useEffect, useState } from 'react';

export interface AbortableMutation {
  /** Abort any in-flight request, install a fresh controller, and return its signal. */
  supersede: () => AbortSignal;
  /** Abort the current request with a named AbortError reason (e.g. 'reset'). */
  abort: (reason: string) => void;
  /** The current request's signal, if one is in flight. */
  readonly signal: AbortSignal | null;
}

function createAbortableMutation(): AbortableMutation {
  let controller: AbortController | null = null;
  return {
    supersede() {
      controller?.abort(new DOMException('superseded', 'AbortError'));
      controller = new AbortController();
      return controller.signal;
    },
    abort(reason: string) {
      controller?.abort(new DOMException(reason, 'AbortError'));
    },
    get signal() {
      return controller?.signal ?? null;
    },
  };
}

// Owns an AbortController across a hook's lifetime for the streaming/LLM hooks
// (enhance, infer). Aborts on unmount, and supersede() aborts any prior
// in-flight request BEFORE installing the fresh controller so a superseding run
// can never strand an un-abortable controller. The returned object is stable
// across renders, so it is safe in useCallback dependency arrays.
export function useAbortableMutation(): AbortableMutation {
  const [mutation] = useState(createAbortableMutation);
  useEffect(() => () => {
    mutation.abort('hook unmount');
  }, [mutation]);
  return mutation;
}
