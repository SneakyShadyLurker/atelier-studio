import { MAX_PROMPT_CHARS, type AiFillRequest, type SseTerminalError } from '@atelier/shared';
import {
  AI_FILL_FIELD_SEPARATOR,
  AI_FILL_RECORD_SEPARATOR,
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
import { buildAiFillSystemPrompt, buildAiFillUserContent, buildKimiAiFillSystemPrompt } from '../prompts/aiFillSystemPrompt';
import { isLikelyModelRefusal } from '../prompts/modelOutput';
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

export function splitFills(text: string): string[] {
  const parts = trimTrailingEmpty(text.split(AI_FILL_FIELD_SEPARATOR_RE).map((s) => s.trim()));
  let start = 0;
  while (start < parts.length && parts[start] === '') start += 1;
  return parts.slice(start);
}

export function splitRecords(text: string): string[] {
  return trimTrailingEmpty(text.split(AI_FILL_RECORD_SEPARATOR_RE));
}

/**
 * A fill that is really the writer refusing. Left unchecked it is assembled into
 * the prompt and rendered as unreadable paragraphs of prose by the image model.
 * Refusals are deterministic, not a transient format miss, so they are never
 * retried — the roll fails and the attempt is logged for moderation review.
 */
export function refusedFillIndex(fills: readonly string[]): number {
  return fills.findIndex((fill) => isLikelyModelRefusal(fill));
}

/** Operational counts only; refused prompts must never enter logs. */
export function logRefusal(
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
export function perSlotWordBudgetFor(modelId: string, staticSegments: readonly string[], slotCount: number): number {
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

/** Both the interactive preview and a durable batch use the same writer and validation. */
export async function runSingleFill(
  deps: FillDeps,
  input: AiFillRequest,
  resolved: ResolvedTextModelOk,
  signal: AbortSignal,
): Promise<FillResult> {
  const { config, logger, userId } = deps;
  const { staticSegments, instructions, modelId, simulate } = input;
  const skeleton = buildAiFillSkeleton(staticSegments);
  const textModel = resolved.model;
  const reasoningEffort = resolved.effort;
  const usesGenericPrompt = textModel.promptVariant === 'generic';
  // Generate and Simulate use the same centralized route. One provider owns
  // the full fill request and its format retry; it never falls through to
  // another model.
  const provider = textProviderForResolved(config, deps.text, textModel);
  const perSlotWordBudget = perSlotWordBudgetFor(modelId, staticSegments, instructions.length);
  const buildSystemPrompt = usesGenericPrompt
    ? buildAiFillSystemPrompt
    : buildKimiAiFillSystemPrompt;
  const systemPrompt = buildSystemPrompt({
    modelId,
    slotCount: instructions.length,
    perSlotWordBudget,
  });
  const userContent = buildAiFillUserContent({ skeleton, instructions });
  const providerInput = {
    systemPrompt,
    userContent,
    ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    signal.throwIfAborted();
    const result = await provider.aiFill(providerInput, signal);
    signal.throwIfAborted();
    if (result.type === 'failed') {
      logger.warn(
        { event: 'ai_fill_upstream', textModelId: textModel.id, failureKind: result.kind, status: result.status, userId },
        'ai-fill upstream error',
      );
      return { event: 'error', data: textFailureToSseError(result, SAFE_ERROR_MESSAGE) };
    }
    const fills = splitFills(result.text);
    const slot = refusedFillIndex(fills);
    if (slot >= 0) {
      logRefusal(logger, {
        event: 'ai_fill_refusal', userId, textModelId: textModel.id, modelId, slot,
        skeleton, instructions, refusal: fills[slot] ?? '',
      });
      return { event: 'error', data: WRITER_REFUSAL_SSE_ERROR };
    }
    if (fills.length === instructions.length && fills.every((fill) => fill.length > 0)) {
      const prompt = assembleAiFillPrompt(staticSegments, fills);
      if (prompt.length > MAX_PROMPT_CHARS) {
        return { event: 'error', data: {
          message: `Filled prompt is too long — ${prompt.length} / ${MAX_PROMPT_CHARS} chars.`,
          code: 'over-length',
        } };
      }
      return { event: 'result', data: { prompt, fills } };
    }
    if (attempt === 0) {
      logger.info({
        event: simulate ? 'ai_fill_simulate_retry' : 'ai_fill_mismatch_retry', textModelId: textModel.id,
        retryReason: fills.length !== instructions.length ? 'count-mismatch' : 'empty-fill',
        ...(fills.length !== instructions.length ? { got: fills.length } : {}), want: instructions.length, userId,
      }, 'ai-fill format miss — retrying');
    } else {
      logger.warn({ event: 'ai_fill_count_mismatch', got: fills.length, want: instructions.length, userId }, 'ai-fill count mismatch');
    }
  }
  return { event: 'error', data: { message: SAFE_ERROR_MESSAGE, code: 'count-mismatch' } };
}
