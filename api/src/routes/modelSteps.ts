import { Hono, type Context } from 'hono';
import type { ModelStepsSettingsResponse, MossFastModeSettingsResponse } from '@atelier/shared';
import { MODEL_STEPS_MAX, MODEL_STEPS_MIN } from '@atelier/shared';
import type { Config } from '../config';
import { findModelForUser, visibleModelsForUser, type RegistryEntry } from '../providers/registry';
import { readModelStepsOverrides, readMossFastMode, writeModelStepsOverride, writeMossFastMode } from '../routing/modelStepsPreference';
import type { AppEnv } from '../server-env';
import { NO_STORE_CACHE_CONTROL, parseBody, parseParams } from './_http';
import { ModelStepsModelParam, ModelStepsPutBody, MossFastModePutBody } from './modelSteps.schema';

type SteppedEntry = RegistryEntry & { readonly defaultSteps: number };

function isSteppedEntry(entry: RegistryEntry): entry is SteppedEntry {
  return entry.defaultSteps !== undefined;
}

/** Registered models with a step concept that this user may see. */
function visibleSteppedEntries(config: Config, userId: string): readonly SteppedEntry[] {
  return visibleModelsForUser(config, userId).filter(isSteppedEntry);
}

function settingsResponse(c: Context<AppEnv>): ModelStepsSettingsResponse {
  const overrides = readModelStepsOverrides(c.var.db, c.var.userId);
  return {
    models: visibleSteppedEntries(c.var.config, c.var.userId).map((entry) => ({
      modelId: entry.model.id,
      name: entry.model.name,
      defaultSteps: entry.defaultSteps,
      steps: overrides.get(entry.model.id) ?? null,
    })),
    min: MODEL_STEPS_MIN,
    max: MODEL_STEPS_MAX,
  };
}

function mossAvailable(c: Context<AppEnv>): boolean {
  return visibleSteppedEntries(c.var.config, c.var.userId).some((entry) => entry.localFamily === 'moss');
}

function mossSettings(c: Context<AppEnv>): MossFastModeSettingsResponse {
  const available = mossAvailable(c);
  return { available, enabled: available && readMossFastMode(c.var.db, c.var.userId) };
}

export const modelStepsRoutes = new Hono<AppEnv>()
  .get('/settings/moss-fast-mode', (c) => {
    c.header('Cache-Control', NO_STORE_CACHE_CONTROL);
    return c.json(mossSettings(c));
  })
  .put('/settings/moss-fast-mode', async (c) => {
    if (!mossAvailable(c)) return c.json({ error: 'not found' }, 404);
    const parsed = await parseBody(c, MossFastModePutBody);
    if (!parsed.ok) return parsed.response;
    writeMossFastMode(c.var.db, c.var.userId, parsed.value.enabled);
    c.header('Cache-Control', NO_STORE_CACHE_CONTROL);
    return c.json(mossSettings(c));
  })
  .get('/settings/model-steps', (c) => {
    c.header('Cache-Control', NO_STORE_CACHE_CONTROL);
    return c.json(settingsResponse(c));
  })
  .put('/settings/model-steps/:modelId', async (c) => {
    const params = parseParams(c, ModelStepsModelParam);
    if (!params.ok) return params.response;
    // Unknown, step-less and gated models are indistinguishable (leak-safe 404).
    const entry = findModelForUser(params.value.modelId, c.var.config, c.var.userId);
    if (!entry || !isSteppedEntry(entry)) {
      return c.json({ error: 'not found' }, 404);
    }
    const parsed = await parseBody(c, ModelStepsPutBody);
    if (!parsed.ok) return parsed.response;

    writeModelStepsOverride(c.var.db, c.var.userId, entry.model.id, parsed.value.steps, entry.defaultSteps);
    c.header('Cache-Control', NO_STORE_CACHE_CONTROL);
    return c.json(settingsResponse(c));
  });
