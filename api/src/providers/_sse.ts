import { createSseFrameAssembler, parseSseFrame } from '@atelier/shared/sse';
import type { SseFrame } from '@atelier/shared/sse';
import { readChunksBounded, tryParseJson } from './_http';

// The api's name for a parsed SSE frame. The parser primitive itself is
// shared with the web client (shared/src/sse.ts) so both sides of the wire
// agree on the frame grammar; this module only adds the streaming +
// byte-limit wrapper the provider adapters need. `raw` carries the frame's
// unparsed text so adapters can recover payloads a spec-compliant parse
// drops (CLIProxyAPI pretty-prints JSON across lines without per-line
// `data:` prefixes — see frameDataText in cliproxy.ts).
export type ParsedSseFrame = SseFrame & { raw: string };

// The oversize callback MUST throw — the `: never` return makes a
// normally-returning implementation a compile error. Each adapter supplies
// its own typed error (mirrors _http.ts BoundedReadOptions.onOversize).
export type OnSseOversize = (limit: number, total: number) => never;

// CLIProxyAPI (7.2.50) pretty-prints JSON payloads inside SSE frames: only
// the first line carries the `data:` prefix, so the spec-compliant parser
// keeps `{` and drops the continuation lines (they read as unknown SSE
// fields). This mangled every in-stream image error — output-stage moderation
// surfaced as a generic `raw: "{"` provider failure. Recover by
// re-reading the raw frame from its first data line onward, prefix stripped,
// continuation lines kept verbatim — used only when that text parses as JSON
// while the spec-parsed data does not. Every readSseFrames consumer should
// read payloads through this accessor rather than frame.data directly.
export function frameDataText(frame: ParsedSseFrame): string {
  return frameData(frame).text;
}

/** A frame's payload text and its JSON parse (the text itself when it is not JSON). */
export interface FrameData {
  readonly text: string;
  readonly parsed: unknown;
}

// frameDataText plus the parse it already did, for callers that need the
// JSON: an image frame carries megabytes of base64, so parsing it again per
// consumer cost a full JSON.parse each time. `parsed` is always
// `tryParseJson(text)`.
export function frameData(frame: ParsedSseFrame): FrameData {
  const parsed = tryParseJson(frame.data);
  if (typeof parsed !== 'string') return { text: frame.data, parsed };
  const match = /^data:[ ]?/m.exec(frame.raw);
  if (!match) return { text: frame.data, parsed };
  const candidate = frame.raw.slice(match.index + match[0].length);
  const recovered = tryParseJson(candidate);
  return typeof recovered !== 'string' ? { text: candidate, parsed: recovered } : { text: frame.data, parsed };
}

export async function* readSseFrames(
  body: ReadableStream<Uint8Array>,
  byteLimit: number,
  onOversize: OnSseOversize,
  signal?: AbortSignal,
): AsyncGenerator<ParsedSseFrame> {
  const decoder = new TextDecoder();
  const assembler = createSseFrameAssembler();
  for await (const chunk of readChunksBounded(body, byteLimit, onOversize, signal)) {
    for (const raw of assembler.push(decoder.decode(chunk, { stream: true }))) {
      const parsed = parseSseFrame(raw);
      if (parsed) yield { ...parsed, raw };
    }
  }
}
