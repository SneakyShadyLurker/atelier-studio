import type { Batch } from '@atelier/shared';

/** The queue position as the feed shows it, on the batch header and its queued tiles. */
export function queueLabel(queueLengthAhead: number | undefined): string {
  if (queueLengthAhead === undefined) return 'Queued';
  return queueLengthAhead > 0
    ? `Queued, ${String(queueLengthAhead)} ahead`
    : 'Queued, next';
}

/** A batch can be accepted before its prompt exists. Only show real text to prompt actions. */
export function batchPromptLabel(batch: Pick<Batch, 'prompt' | 'status'>): string {
  if (batch.prompt) return batch.prompt;
  if (batch.status === 'queued') return 'Preparing prompt…';
  if (batch.status === 'running') return 'Generating image…';
  return 'Prompt unavailable';
}
