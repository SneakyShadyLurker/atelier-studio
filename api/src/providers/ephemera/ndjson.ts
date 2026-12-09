// Bounded NDJSON line reader for the Ephemera character-card stream. Yields
// each non-blank line (Ephemera's keepalives are blank lines) and refuses a
// body past `maxBytes`, so a hostile or runaway peer cannot grow memory.

import { readChunksBounded, ResponseTooLargeError } from '../_http';

export class NdjsonOversizeError extends ResponseTooLargeError {
  constructor(maxBytes: number, seenBytes = maxBytes + 1) {
    super(`ndjson body exceeded ${maxBytes} bytes`, maxBytes, seenBytes);
    this.name = 'NdjsonOversizeError';
  }
}

export interface NdjsonReadOptions {
  readonly maxBytes: number;
  readonly signal?: AbortSignal;
}

export async function* readNdjsonLines(
  body: ReadableStream<Uint8Array>,
  options: NdjsonReadOptions,
): AsyncGenerator<string, void, undefined> {
  const decoder = new TextDecoder();
  let buffered = '';
  const onOversize = (limit: number, total: number): never => {
    throw new NdjsonOversizeError(limit, total);
  };
  for await (const chunk of readChunksBounded(body, options.maxBytes, onOversize, options.signal)) {
    buffered += decoder.decode(chunk, { stream: true });
    let newline = buffered.indexOf('\n');
    while (newline !== -1) {
      const line = buffered.slice(0, newline).trim();
      buffered = buffered.slice(newline + 1);
      if (line.length > 0) yield line;
      newline = buffered.indexOf('\n');
    }
  }
  const last = (buffered + decoder.decode()).trim();
  if (last.length > 0) yield last;
}
