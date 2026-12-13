import { Hono } from 'hono';
import {
  MAX_PROMPT_CHARS,
  type AiFillBackendFrame,
  type AiFillBatchSseEvent,
} from '@atelier/shared';
import {
  assembleAiFillPrompt,
  buildAiFillSkeleton,
} from '@atelier/shared/ai-fill';
import {
  logRefusal, perSlotWordBudgetFor, refusedFillIndex, resolveAiFillModel, runSingleFill,
  SAFE_ERROR_MESSAGE, singleFillTimeout, splitFills, splitRecords,
} from '../../orchestrator/singleAiFill';
import type { AppEnv } from '../../server-env';
import { withLlmSlot } from '../../lifecycle/withLlmSlot';
import { enhancePool } from '../../orchestrator/llmAdmission';
import { textModelFailureBody, textProviderForResolved } from '../../providers/textRouting';
import type { AiFillResult } from '../../providers/text/featureHelpers';
import { textLaneBackgroundSlots } from '../../providers/text/lane';
import { aiFillBatchRouteTimeoutMs } from '../../providers/text/textBudgets';
import { parseBody } from '../_http';
import { AiFillBatchRequestSchema, AiFillRequestSchema } from './aiFill.schema';
import { partitionAiFillBatch } from './aiFillGroups';
import {
  buildAiFillBatchSystemPrompt,
  buildAiFillBatchUserContent,
  buildAiFillSystemPrompt,
  buildAiFillUserContent,
  buildKimiAiFillBatchSystemPrompt,
  buildKimiAiFillSystemPrompt,
} from '../../prompts/aiFillSystemPrompt';
import { textFailureToSseError, WRITER_REFUSAL_SSE_ERROR } from '../../lifecycle/llm-error';
import type { TextModelRecord } from '../../db/textProviders';

interface ParsedBatchItem {
  readonly fills: string[];
  readonly mismatched: boolean;
  /** Index of the refused fill, or -1. Kept apart from `mismatched` so a refusal never triggers the group retry. */
  readonly refusedSlot: number;
}

function parseBatchResponse(
  text: string,
  items: readonly { readonly instructions: readonly string[] }[],
): ParsedBatchItem[] | null {
  const records = splitRecords(text);
  if (records.length > items.length) return null;
  const parsed = items.map((item, index) => {
    const record = records[index];
    if (record === undefined) return { fills: [], mismatched: true, refusedSlot: -1 };
    const fills = splitFills(record);
    const wanted = item.instructions.length;
    return {
      fills,
      mismatched: fills.length !== wanted || fills.some((fill) => fill.length === 0),
      refusedSlot: refusedFillIndex(fills),
    };
  });
  // A refusal plus any malformed or missing record makes positional salvage
  // unsafe: a later healthy record may belong to a different item.
  const refusalWithMismatch = parsed.some((item) => item.refusedSlot >= 0)
    && parsed.some((item) => item.mismatched);
  return refusalWithMismatch ? parsed.map((item) => ({ ...item, mismatched: true })) : parsed;
}

type BatchItemResult = Extract<AiFillBatchSseEvent, { event: 'result' }>['data']['items'][number];

/** The advisory `backend` frame naming the serving row. */
function backendFrame(model: TextModelRecord): AiFillBackendFrame {
  return { modelId: model.id, label: model.displayName };
}

export const aiFillRoutes = new Hono<AppEnv>().post('/prompts/ai-fill', async (c) => {
  const parsed = await parseBody(c, AiFillRequestSchema);
  if (!parsed.ok) return parsed.response;
  const resolved = resolveAiFillModel(c.var, parsed.value.modelId);
  if (!resolved.ok) return c.json(textModelFailureBody(resolved.reason), 409);
  return withLlmSlot(c, enhancePool, c.var.userId, 2, () => ({
    timeoutMs: singleFillTimeout(c.var.config, resolved),
    disconnect: c.req.raw.signal,
    run: async ({ send, signal, timedOut, clientDisconnected }) => {
      try {
        send('backend', backendFrame(resolved.model));
        const result = await runSingleFill(c.var, { ...parsed.value, simulate: parsed.value.simulate === true }, resolved, signal);
        send(result.event, result.data);
      } catch (error) {
        // The stream reader can cancel before the request signal aborts.
        if (clientDisconnected() || (signal.aborted && !timedOut())) return;
        c.var.logger[timedOut() ? 'warn' : 'error'](
          { err: error, event: timedOut() ? 'ai_fill_timeout' : 'ai_fill_crash', userId: c.var.userId },
          'ai-fill failed',
        );
        send('error', textFailureToSseError(null, SAFE_ERROR_MESSAGE));
      }
    },
  }));
}).post('/prompts/ai-fill/batch', async (c) => {
  const parsed = await parseBody(c, AiFillBatchRequestSchema);
  if (!parsed.ok) return parsed.response;
  const { items, modelId } = parsed.value;
  const config = c.var.config;
  const logger = c.var.logger;
  const userId = c.var.userId;

  const prepared = items.map((item, index) => ({
    index,
    item,
    skeleton: buildAiFillSkeleton(item.staticSegments),
    perSlotWordBudget: perSlotWordBudgetFor(modelId, item.staticSegments, item.instructions.length),
  }));
  // The whole batch shares one image-model target, so one model serves it.
  const resolved = resolveAiFillModel(c.var, modelId);
  if (!resolved.ok) return c.json(textModelFailureBody(resolved.reason), 409);
  const textModel = resolved.model;
  const reasoningEffort = resolved.effort;
  const backgroundSlots = textLaneBackgroundSlots(resolved.provider.maxConcurrency);
  const timeoutMs = aiFillBatchRouteTimeoutMs(textModel.latencyProfile, config.RESILIENT_MAX_BACKOFF_MS);

  return withLlmSlot(c, enhancePool, userId, 2, () => ({
    timeoutMs,
    disconnect: c.req.raw.signal,
    run: async ({ send, signal, timedOut, clientDisconnected }) => {
      try {
        const outcomes: BatchItemResult[] = items.map(() => ({ ok: false }));
        const aborted = (): boolean => signal.aborted || clientDisconnected();
        let refusals = 0;

        if (aborted()) return;
        const usesGenericPrompt = textModel.promptVariant === 'generic';
        const provider = textProviderForResolved(config, c.var.text, textModel);
        const groups = partitionAiFillBatch(prepared, backgroundSlots);

        type PreparedBatchItem = (typeof prepared)[number];
        type AiFillFailedResult = Extract<AiFillResult, { type: 'failed' }>;

        const runGroup = async (
          group: readonly PreparedBatchItem[],
        ): Promise<{ readonly parsedResponse: ParsedBatchItem[] | null; readonly failure: AiFillFailedResult | null }> => {
          const single = group.length === 1 ? group[0] : undefined;
          const systemPrompt = single !== undefined
            ? (usesGenericPrompt
                ? buildAiFillSystemPrompt
                : buildKimiAiFillSystemPrompt)({
                modelId,
                slotCount: single.item.instructions.length,
                perSlotWordBudget: single.perSlotWordBudget,
              })
            : (usesGenericPrompt
                ? buildAiFillBatchSystemPrompt
                : buildKimiAiFillBatchSystemPrompt)({
                modelId,
                items: group.map(({ item, perSlotWordBudget }) => ({
                  slotCount: item.instructions.length,
                  perSlotWordBudget,
                })),
              });
          const userContent = single !== undefined
            ? buildAiFillUserContent({
                skeleton: single.skeleton,
                instructions: single.item.instructions,
              })
            : buildAiFillBatchUserContent({
                items: group.map(({ item, skeleton }) => ({ skeleton, instructions: item.instructions })),
              });
          const providerInput = {
            systemPrompt,
            userContent,
            batchSize: group.length,
            ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
          };

          let result = await provider.aiFill(providerInput, signal);
          if (aborted()) return { parsedResponse: null, failure: null };
          let parsedResponse = result.type === 'ok'
            ? parseBatchResponse(result.text, group.map(({ item }) => item))
            : null;
          // A refusal collapses an item's slots into one paragraph, so a
          // multi-slot item reads as mismatched too. Check `refusedSlot`
          // explicitly or the deterministic-refusal rule leaks: the group would
          // be re-sent upstream to buy the same answer twice.
          const groupRefused = parsedResponse?.some((item) => item.refusedSlot >= 0) === true;
          if (
            result.type === 'ok'
            && !groupRefused
            && (parsedResponse === null || parsedResponse.every((item) => item.mismatched))
          ) {
            logger.info(
              {
                event: 'ai_fill_batch_mismatch_retry',
                textModelId: textModel.id,
                retryReason: parsedResponse === null ? 'record-count-mismatch' : 'every-item-mismatch',
                ...(parsedResponse === null
                  ? { got: splitRecords(result.text).length, want: group.length }
                  : {}),
                ...(groups.length > 1 ? { groups: groups.length } : {}),
                userId,
              },
              'ai-fill batch format miss — retrying group',
            );
            result = await provider.aiFill(providerInput, signal);
            if (aborted()) return { parsedResponse: null, failure: null };
            parsedResponse = result.type === 'ok'
              ? parseBatchResponse(result.text, group.map(({ item }) => item))
              : null;
          }

          if (result.type === 'failed') {
            logger.warn(
              {
                event: 'ai_fill_batch_upstream',
                textModelId: textModel.id,
                failureKind: result.kind,
                status: result.status,
                ...(groups.length > 1 ? { groups: groups.length } : {}),
                userId,
              },
              'ai-fill batch upstream error',
            );
            return { parsedResponse: null, failure: result };
          }
          return { parsedResponse, failure: null };
        };

        send('backend', backendFrame(textModel));
        const settledGroups = await Promise.allSettled(groups.map(runGroup));
        const groupResults: Awaited<ReturnType<typeof runGroup>>[] = [];
        for (const settled of settledGroups) {
          if (settled.status === 'rejected') throw settled.reason;
          groupResults.push(settled.value);
        }
        if (aborted()) return;

        let firstUpstreamFailure: AiFillFailedResult | null = null;
        for (let groupIdx = 0; groupIdx < groups.length; groupIdx += 1) {
          const group = groups[groupIdx];
          const groupResult = groupResults[groupIdx];
          if (!group || !groupResult) continue;
          if (groupResult.failure !== null) {
            firstUpstreamFailure ??= groupResult.failure;
            continue;
          }
          // A failed or unparseable response leaves every item `{ ok: false }`.
          groupResult.parsedResponse?.forEach((batchItem, groupIndex) => {
            const source = group[groupIndex];
            if (!source) return;
            // Ahead of the mismatch return: a multi-slot refusal is also a count
            // miss, and exiting there would lose the moderation record. The item
            // stays `{ ok: false }`; the client's next-drain fallback re-drives
            // it as a single, which refuses again and surfaces the real reason.
            if (batchItem.refusedSlot >= 0) {
              refusals += 1;
              logRefusal(logger, {
                event: 'ai_fill_batch_refusal',
                userId,
                textModelId: textModel.id,
                modelId,
                slot: batchItem.refusedSlot,
                itemIndex: source.index,
                skeleton: source.skeleton,
                instructions: source.item.instructions,
                refusal: batchItem.fills[batchItem.refusedSlot] ?? '',
              });
              return;
            }
            if (batchItem.mismatched) return;
            const prompt = assembleAiFillPrompt(source.item.staticSegments, batchItem.fills);
            if (prompt.length > MAX_PROMPT_CHARS) return;
            outcomes[source.index] = { ok: true, prompt, fills: batchItem.fills };
          });
        }

        if (outcomes.every((item) => !item.ok)) {
          send(
            'error',
            refusals > 0
              ? WRITER_REFUSAL_SSE_ERROR
              : firstUpstreamFailure !== null
                ? textFailureToSseError(firstUpstreamFailure, SAFE_ERROR_MESSAGE)
                : { message: SAFE_ERROR_MESSAGE, code: 'provider-error' },
          );
          return;
        }
        send('result', { items: outcomes });
      } catch (error) {
        if (clientDisconnected()) return;
        logger[timedOut() ? 'warn' : 'error'](
          { err: error, event: timedOut() ? 'ai_fill_batch_timeout' : 'ai_fill_batch_crash', userId },
          'ai-fill batch failed',
        );
        send('error', textFailureToSseError(null, SAFE_ERROR_MESSAGE));
      }
    },
  }));
});
