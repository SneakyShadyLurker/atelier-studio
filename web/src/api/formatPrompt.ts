import type { EnhancePromptRequest, Model } from '@atelier/shared';
import { MAX_PROMPT_CHARS } from '@atelier/shared';
import { ApiError } from './client';
import { openRetryingSseStream, parseEnhanceStream } from './sse';

/** Why a prompt goes through `/enhance-prompt`: a model's trained format, or an Enhance press. */
export type PromptRewritePurpose = NonNullable<Model['promptFormat']> | 'enhance';

const PURPOSE_NOUN: Record<PromptRewritePurpose, string> = {
  'h3-motion': 'motion prompt',
  enhance: 'enhanced prompt',
};

// Rewrites a FINAL resolved prompt via `/enhance-prompt` (the server picks the
// model-specific system prompt from `modelId`). Used by the submit chokepoint
// for models that declare `Model.promptFormat` and for Enhance presses, which
// generate from the rewrite and never show it in the composer.
//
// Mirrors resolveAiFill's transport semantics: bounded retry on QUEUE_FULL
// 429s (no pool slot was acquired, so retrying cannot double-bill); never
// reconnect after the stream opens (the upstream LLM call has started). A
// stream with no text is a failure, and so is an Enhance stream that ends
// without `done`.
export async function formatPromptForModel(
  request: EnhancePromptRequest,
  purpose: PromptRewritePurpose,
  signal?: AbortSignal,
): Promise<string> {
  const noun = PURPOSE_NOUN[purpose];
  const { body, status, reqId } = await openRetryingSseStream('/enhance-prompt', request, {
    errorFallback: `${noun} request failed`,
    noBodyMessage: `${noun} response did not include a stream`,
    ...(signal ? { signal } : {}),
    jitter: false,
  });

  let acc = '';
  let completed = false;
  // `error` frames throw from the parser (including QuotaExhaustedError for
  // quota-exhausted terminals); `done` ends the stream.
  for await (const event of parseEnhanceStream(body)) {
    if (event.event === 'delta') acc += event.data.text;
    else {
      completed = true;
      break;
    }
  }
  // An Enhance rewrite cut short must not fire as if it were whole. The
  // motion format keeps what arrived, as it always has.
  if (!completed && purpose === 'enhance') {
    signal?.throwIfAborted();
    throw new ApiError(status, `${noun} stream ended before it finished`, undefined, reqId);
  }
  const formatted = acc.trim();
  if (formatted.length === 0) {
    throw new ApiError(status, `${noun} stream ended without content`, undefined, reqId);
  }
  if (formatted.length > MAX_PROMPT_CHARS) {
    throw new ApiError(status, `${noun} exceeded length cap`, undefined, reqId);
  }
  return formatted;
}
