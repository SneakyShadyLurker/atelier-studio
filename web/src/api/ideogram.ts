import { IdeogramSceneSchema, type IdeogramOptions, type IdeogramScene, type Ratio } from '@atelier/shared';
import { requestSseResult } from './sse';

export function previewIdeogram(
  prompt: string, modelId: string, ratio: Ratio, options: IdeogramOptions,
  refImageIds: readonly string[], signal: AbortSignal, enhance = false,
) {
  return requestSseResult('/ideogram/preview', { prompt, modelId, ratio, options, refImageIds, enhance }, {
    signal,
    guard: (value): value is IdeogramScene => IdeogramSceneSchema.safeParse(value).success,
    noBodyMessage: 'Missing Ideogram preview stream.',
    invalidPayloadMessage: 'Invalid Ideogram preview response.',
    errorFallback: 'Ideogram preview failed.',
    streamEndedMessage: 'The Ideogram preview ended without a result.',
  });
}
