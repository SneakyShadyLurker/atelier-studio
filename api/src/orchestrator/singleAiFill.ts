import { MAX_PROMPT_CHARS, type AiFillBatchItem, type AiFillRequest, type SseTerminalError } from '@atelier/shared';
import {
  AI_FILL_FIELD_SEPARATOR,
  AI_FILL_RECORD_SEPARATOR,
  AI_FILL_MAX_INPUT_CHARS,
  assembleAiFillPrompt,
  buildAiFillSkeleton,
  staticSegmentsLength,
} from '@atelier/shared/ai-fill';
import type { Config } from '../config';
import type { AppLogger } from '../observability/logger';
import type { TextServices } from '../routing/textServices';
import type { ResolvedTextModel, ResolvedTextModelOk } from '../routing/textModelResolver';
import { imageModelRouting, textProviderForResolved } from '../providers/textRouting';
import { aiFillPerAttemptTimeoutMs, aiFillRouteTimeoutMs } from '../providers/text/textBudgets';
import {
  buildAiFillSystemPrompt, buildAiFillUserContent, buildKimiAiFillSystemPrompt,
  buildAiFillBatchSystemPrompt, buildAiFillBatchUserContent, buildKimiAiFillBatchSystemPrompt,
} from '../prompts/aiFillSystemPrompt';
import { isLikelyModelRefusal } from '../prompts/modelOutput';
import { isLocalWriter, TextAttempts } from '../providers/text/retry';
import type { AiFillResult } from '../providers/text/featureHelpers';
import { textFailureToSseError, WRITER_REFUSAL_SSE_ERROR } from '../lifecycle/llm-error';
import { promptCharBudgetForModel, promptMinPerSlotWordsForModel } from '../prompts/promptBudget';

export const SAFE_ERROR_MESSAGE = "Couldn't fill the prompt. Please try again.";

function separatorPattern(token: string): RegExp {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(escaped.replaceAll('§', '§?'));
}

const AI_FILL_FIELD_SEPARATOR_RE = separatorPattern(AI_FILL_FIELD_SEPARATOR);
const AI_FILL_RECORD_SEPARATOR_RE = separatorPattern(AI_FILL_RECORD_SEPARATOR);

function trimTrailingEmpty(parts: readonly string[]): string[] {
  let end = parts.length;
  while (end > 0 && parts[end - 1]?.trim() === '') end -= 1;
  return parts.slice(0, end);
}

// Exact arity preserves empty edge slots. Only discard extra wrapping
// separators when doing so leaves an unambiguous full set of fields.
function splitFills(text: string, count: number): string[] {
  const parts = text.split(AI_FILL_FIELD_SEPARATOR_RE).map((s) => s.trim());
  if (parts.length <= count) return parts;
  const trimmed = trimTrailingEmpty(parts);
  let start = 0;
  while (start < trimmed.length && trimmed[start] === '') start += 1;
  return trimmed.slice(start);
}

/** Operational counts only; refused prompts must never enter logs. */
function logRefusal(
  logger: AppLogger,
  input: {
    readonly event: 'ai_fill_refusal' | 'ai_fill_batch_refusal';
    readonly userId: string;
    readonly textModelId: string;
    readonly modelId: string;
    readonly slot: number;
    readonly itemIndex?: number;
    readonly skeleton: string;
    readonly instructions: readonly string[];
    readonly refusal: string;
  },
): void {
  const { event, refusal, instructions, skeleton, ...rest } = input;
  logger.warn(
    {
      event,
      ...rest,
      skeletonChars: skeleton.length,
      instructionCount: instructions.length,
      refusalChars: refusal.length,
    },
    'ai-fill refused — prompt withheld from the image model',
  );
}

// Words each slot may use: the model's prompt budget left after the static
// text, split across the slots (~6 chars per word), floored at the model's
// per-slot minimum.
function perSlotWordBudgetFor(modelId: string, staticSegments: readonly string[], slotCount: number): number {
  return Math.max(
    promptMinPerSlotWordsForModel(modelId),
    Math.floor((promptCharBudgetForModel(modelId) - staticSegmentsLength(staticSegments)) / Math.max(1, slotCount) / 6),
  );
}

interface FillDeps {
  readonly userId: string;
  readonly config: Config;
  readonly text: TextServices;
  readonly logger: AppLogger;
}

export function resolveAiFillModel(deps: FillDeps, modelId: string): ResolvedTextModel {
  return deps.text.resolve({ userId: deps.userId, task: 'ai-fill', ...imageModelRouting(deps.config, modelId, deps.userId) });
}

export function singleFillTimeout(config: Config, resolved: ResolvedTextModelOk): number {
  const timeout = aiFillPerAttemptTimeoutMs(resolved.model.latencyProfile, config.AI_FILL_PER_ATTEMPT_TIMEOUT_MS);
  return aiFillRouteTimeoutMs([timeout, timeout], config.RESILIENT_MAX_BACKOFF_MS);
}

type FillResult =
  | { event: 'result'; data: { prompt: string; fills: string[] } }
  | { event: 'error'; data: SseTerminalError };

/** Rebuild the prompt from the original segments, never by replacing marker
 * text. A fill can itself contain a marker, and neighbouring fills can touch. */
export function pendingFillRequest(item: AiFillBatchItem, fills: readonly string[]) {
  const staticSegments: string[] = [];
  const instructions: string[] = [];
  const slots: number[] = [];
  let segment = item.staticSegments[0] ?? '';
  item.instructions.forEach((instruction, index) => {
    const fill = fills[index];
    if (fill) segment += fill;
    else {
      slots.push(index);
      instructions.push(instruction);
      staticSegments.push(segment);
      segment = '';
    }
    segment += item.staticSegments[index + 1] ?? '';
  });
  staticSegments.push(segment);
  return { staticSegments, instructions, slots };
}

interface FillState {
  readonly index: number;
  readonly item: AiFillBatchItem;
  readonly fills: string[];
  retriedFormat: boolean;
  result?: FillResult;
}

function prepare(state: FillState, modelId: string) {
  const { staticSegments, instructions, slots } = pendingFillRequest(state.item, state.fills);
  const slotCount = instructions.length;
  return {
    state, slots, instructions, slotCount,
    skeleton: buildAiFillSkeleton(staticSegments),
    perSlotWordBudget: perSlotWordBudgetFor(modelId, staticSegments, slotCount),
    inputLength: staticSegmentsLength(staticSegments) + instructions.reduce((n, instruction) => n + instruction.length, 0),
  };
}

type Prepared = ReturnType<typeof prepare>;

function parseRecords(text: string, pending: readonly Prepared[]) {
  const records = trimTrailingEmpty(text.split(AI_FILL_RECORD_SEPARATOR_RE));
  const parsed = records.map((record, index) => {
    const fills = splitFills(record, pending[index]?.slotCount ?? 0);
    return { fills, refused: fills.map(isLikelyModelRefusal) };
  });
  const refusal = parsed.find((row) => row.refused.includes(true));
  // A refusal may collapse its own slots into one paragraph. A different
  // malformed or missing record makes positional salvage unsafe: the writer
  // may have joined the next item's text to the refusal.
  const ambiguous = records.length > pending.length || (refusal && (
    records.length < pending.length || parsed.some((row, i) =>
      !row.refused.includes(true) && (row.fills.length !== pending[i]?.slotCount || !row.fills.some(Boolean)))
  ));
  if (!ambiguous) return parsed;
  const refused = refusal?.fills[refusal.refused.indexOf(true)];
  if (!refused) return [];
  // Only a single pending item can own an unpositioned refusal.
  return pending.length === 1 ? [{ fills: [refused], refused: [true] }] : null;
}

function overLength(length: number): FillResult {
  return { event: 'error', data: {
    message: `Filled prompt is too long — ${length} / ${MAX_PROMPT_CHARS} chars.`,
    code: 'over-length',
  } };
}

/** Run one ordered group within a single provider lane and attempt budget.
 * Each round drops finished items, and compacts partial items to their holes. */
export async function runFillGroup(
  deps: FillDeps,
  entries: readonly { readonly index: number; readonly item: AiFillBatchItem }[],
  modelId: string,
  resolved: ResolvedTextModelOk,
  signal: AbortSignal,
  options: { readonly groups?: number; readonly simulate?: boolean },
): Promise<FillResult[]> {
  const states: FillState[] = entries.map(({ item, index }) => ({
    item, index, fills: item.instructions.map(() => ''), retriedFormat: false,
  }));
  return resolveFillStates(deps, states, modelId, resolved, signal, options, new TextAttempts());
}

async function resolveFillStates(
  deps: FillDeps,
  states: readonly FillState[],
  modelId: string,
  resolved: ResolvedTextModelOk,
  signal: AbortSignal,
  options: { readonly groups?: number; readonly simulate?: boolean },
  attempts: TextAttempts,
): Promise<FillResult[]> {
  const { config, logger, userId } = deps;
  const { model, effort } = resolved;
  const provider = textProviderForResolved(config, deps.text, model);
  const local = isLocalWriter(resolved.provider);
  const generic = model.promptVariant === 'generic';
  const singleSystem = generic ? buildAiFillSystemPrompt : buildKimiAiFillSystemPrompt;
  const batchSystem = generic ? buildAiFillBatchSystemPrompt : buildKimiAiFillBatchSystemPrompt;
  // No positions survived the refusal. Split once, carrying both the paid
  // slots and the remaining per-prompt budget through the provider lane.
  const isolate = async (pending: readonly Prepared[]) => {
    await Promise.all(pending.map(({ state }) => resolveFillStates(
      deps, [state], modelId, resolved, signal, options, new TextAttempts(attempts.remaining),
    )));
  };
  const batch = options.groups !== undefined;
  const mismatch: FillResult = { event: 'error', data: {
    message: SAFE_ERROR_MESSAGE, code: batch ? 'provider-error' : 'count-mismatch',
  } };
  while (attempts.remaining > 0) {
    signal.throwIfAborted();
    const pending = states.filter((state) => !state.result).map((state) => prepare(state, modelId));
    if (pending.length === 0) break;
    // A long fill can increase the context beyond the original request.
    if (pending.reduce((n, row) => n + row.inputLength, 0) >= AI_FILL_MAX_INPUT_CHARS) break;
    const single = pending.length === 1 ? pending[0] : undefined;
    attempts.take();
    let result: AiFillResult;
    try {
      result = await provider.aiFill({
        attempts,
        systemPrompt: single
          ? singleSystem({ modelId, slotCount: single.slotCount, perSlotWordBudget: single.perSlotWordBudget })
          : batchSystem({ modelId, items: pending }),
        userContent: single ? buildAiFillUserContent(single) : buildAiFillBatchUserContent({ items: pending }),
        ...(batch ? { batchSize: pending.length } : {}),
        ...(effort === undefined ? {} : { reasoningEffort: effort }),
      }, signal);
    } catch (error) {
      if (!batch || signal.aborted) throw error;
      // An unexpected provider exception must not discard completed rows
      // from this group or any other group. Leave only pending rows failed.
      logger.error({ event: 'ai_fill_batch_crash', textModelId: model.id, userId }, 'ai-fill group failed');
      break;
    }
    signal.throwIfAborted();
    if (result.type === 'failed') {
      logger.warn({
        event: batch ? 'ai_fill_batch_upstream' : 'ai_fill_upstream', textModelId: model.id,
        failureKind: result.kind, status: result.status, userId,
        ...(options.groups && options.groups > 1 ? { groups: options.groups } : {}),
      }, 'ai-fill upstream error');
      if (result.kind === 'content-filter' && !result.moderation && pending.length > 1 && attempts.remaining > 0) {
        await isolate(pending);
        break;
      }
      const data = textFailureToSseError(result, SAFE_ERROR_MESSAGE);
      for (const { state } of pending) state.result = { event: 'error', data };
      break;
    }

    const records = parseRecords(result.text, pending);
    if (!records) {
      if (attempts.remaining > 0) await isolate(pending);
      else {
        logger.warn({
          event: 'ai_fill_batch_refusal', userId, textModelId: model.id, modelId, itemCount: pending.length,
        }, 'ai-fill batch refused without an item index');
        for (const { state } of pending) state.result = { event: 'error', data: WRITER_REFUSAL_SSE_ERROR };
      }
      break;
    }
    for (const [i, request] of pending.entries()) {
      const { state, slots, instructions, skeleton } = request;
      const { fills, refused } = records[i] ?? { fills: [], refused: [] };
      const rejected = refused.indexOf(true);
      if (rejected >= 0 && (!local || attempts.remaining === 0)) {
        logRefusal(logger, {
          event: batch ? 'ai_fill_batch_refusal' : 'ai_fill_refusal', userId, textModelId: model.id,
          modelId, slot: slots[rejected] ?? rejected, ...(batch ? { itemIndex: state.index } : {}),
          skeleton, instructions, refusal: fills[rejected] ?? '',
        });
        state.result = { event: 'error', data: WRITER_REFUSAL_SSE_ERROR };
        continue;
      }

      let progress = false;
      // Without every separator the slot positions are unknowable. Never
      // disturb a previously accepted fill, even on a malformed retry.
      if (fills.length === slots.length) {
        for (const [position, slot] of slots.entries()) {
          const fill = fills[position];
          if (!fill || refused[position]) continue;
          state.fills[slot] = fill;
          progress = true;
        }
      }
      const holes = state.fills.filter((fill) => !fill).length;
      const length = staticSegmentsLength(state.item.staticSegments) + staticSegmentsLength(state.fills);
      if (length + holes > MAX_PROMPT_CHARS) {
        state.result = overLength(length + holes);
      } else if (holes === 0) {
        state.result = { event: 'result', data: {
          prompt: assembleAiFillPrompt(state.item.staticSegments, state.fills),
          fills: state.fills,
        } };
      } else if (progress) {
        state.retriedFormat = false;
      } else if (rejected < 0) {
        if (state.retriedFormat || attempts.remaining === 0) {
          state.result = mismatch;
          continue;
        }
        state.retriedFormat = true;
        logger.info({
          event: batch ? 'ai_fill_batch_mismatch_retry' : options.simulate ? 'ai_fill_simulate_retry' : 'ai_fill_mismatch_retry',
          textModelId: model.id, userId, got: fills.length, want: slots.length,
          retryReason: fills.length !== slots.length ? 'count-mismatch' : 'empty-fill',
        }, 'ai-fill format miss');
      }
    }
  }
  return states.map((state) => state.result ?? mismatch);
}

/** Both the interactive preview and a durable batch use the same writer and validation. */
export async function runSingleFill(
  deps: FillDeps,
  input: AiFillRequest,
  resolved: ResolvedTextModelOk,
  signal: AbortSignal,
): Promise<FillResult> {
  const [result] = await runFillGroup(deps, [{ index: 0, item: input }], input.modelId, resolved, signal, {
    simulate: input.simulate === true,
  });
  if (!result) throw new Error('Missing fill result');
  return result;
}
