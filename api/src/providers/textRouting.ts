import type { ApiErrorCode } from '@atelier/shared';
import type { Config } from '../config';
import type { TextResolveFailure } from '../routing/textModelResolver';
import type { TextServices } from '../routing/textServices';
import type { TextModelRecord } from '../db/textProviders';
import { findModelForUser } from './registry';
import { textModelProviderFor } from './text/registry';
import type { TextModelProvider } from './text/textModel';

// Every text call resolves a model (`c.var.text.resolve`) and then asks for
// that row's feature provider here. The registry caches per row and revision
// and honors the test override.

/** The feature provider for the model the resolver picked. */
export function textProviderForResolved(
  config: Config,
  text: Pick<TextServices, 'store'>,
  model: Pick<TextModelRecord, 'id'>,
): TextModelProvider {
  return textModelProviderFor(config, text.store, model.id);
}

/**
 * The resolver's `imageModelId` for a request's image-model id: only a model
 * registered for this user selects a prompt writer; anything else, including
 * a local row the user may not use, routes without one.
 */
export function imageModelRouting(
  config: Config,
  modelId: string | undefined,
  userId: string,
): { readonly imageModelId?: string } {
  const entry = modelId === undefined ? null : findModelForUser(modelId, config, userId);
  return entry ? { imageModelId: entry.model.id } : {};
}

/** Error envelope for a call no text model can serve (spec § 7). Always a 409. */
export interface TextModelFailureBody {
  readonly error: string;
  readonly code: ApiErrorCode;
}

const FAILURES: Readonly<Record<TextResolveFailure, TextModelFailureBody>> = {
  'not-configured': {
    error: 'No text model is set up. An admin can add one in Settings, under Providers.',
    code: 'TEXT_MODEL_NOT_CONFIGURED',
  },
  'no-vision-model': {
    error: 'None of the available text models accepts images. Remove the reference images or ask an admin to enable image input on a model.',
    code: 'TEXT_MODEL_NO_VISION',
  },
  'pin-unavailable': {
    error: 'The text model set for this image model is turned off or unavailable. Ask an admin to check Shared setup in Settings.',
    code: 'TEXT_MODEL_UNAVAILABLE',
  },
};

export function textModelFailureBody(reason: TextResolveFailure): TextModelFailureBody {
  return FAILURES[reason];
}
