import { Hono } from 'hono';
import type { AppEnv } from '../../server-env';
import { ensureUser } from '../../db/users';
import { reorderOwned } from '../../db/reorder';
import { imageModelRouting, textModelFailureBody } from '../../providers/textRouting';
import { libraryOverviewForUser } from './libraryOverviewDb';
import { parseBody, parseParams, reorderErrorResponse } from '../_http';
import { DraftTemplateRequestSchema, IdParam, TemplateCreate, TemplatePatch } from '../prompts.schema';
import {
  countRows,
  countUnplacedReasons,
  isUniqueConstraintError,
  nextSortOrder,
  parseOrder,
  PromptLimitError,
  promptLibrary,
  runDraftSse,
  templateById,
} from './_shared';

export const templatesRoutes = new Hono<AppEnv>()
  .post('/prompts/templates', async (c) => {
    const parsed = await parseBody(c, TemplateCreate);
    if (!parsed.ok) return parsed.response;
    if (Buffer.byteLength(parsed.value.body, 'utf8') > c.var.config.MAX_TEMPLATE_BODY_BYTES) {
      return c.json({ error: 'template body too large' }, 409);
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    try {
      const created = c.var.db.transaction(() => {
        ensureUser(c.var.db, c.var.userId, now);
        const count = countRows(c.var.db, 'prompt_templates', c.var.userId);
        if (count >= c.var.config.MAX_PROMPT_TEMPLATES) throw new PromptLimitError('template limit reached');
        const next = nextSortOrder(c.var.db, 'prompt_templates', c.var.userId);
        c.var.db
          .query(
            `INSERT INTO prompt_templates
               (id, user_id, name, body, notes, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(id, c.var.userId, parsed.value.name, parsed.value.body, parsed.value.notes ?? null, next, now, now);
        return templateById(c.var.db, c.var.userId, id);
      })();
      if (!created) return c.json({ error: 'internal error' }, 500);
      return c.json(created, 201);
    } catch (error) {
      if (error instanceof PromptLimitError) return c.json({ error: error.message }, 409);
      if (isUniqueConstraintError(error, 'prompt_templates')) return c.json({ error: 'name already used' }, 409);
      throw error;
    }
  })
  .patch('/prompts/templates/:id', async (c) => {
    const params = parseParams(c, IdParam);
    if (!params.ok) return params.response;
    const parsed = await parseBody(c, TemplatePatch);
    if (!parsed.ok) return parsed.response;
    if (
      parsed.value.body !== undefined &&
      Buffer.byteLength(parsed.value.body, 'utf8') > c.var.config.MAX_TEMPLATE_BODY_BYTES
    ) {
      return c.json({ error: 'template body too large' }, 409);
    }

    try {
      const updated = c.var.db.transaction(() => {
        const existing = templateById(c.var.db, c.var.userId, params.value.id);
        if (!existing) return null;
        const now = Date.now();
        const assignments: string[] = [];
        const values: (string | number | null)[] = [];
        if (parsed.value.name !== undefined) {
          assignments.push('name = ?');
          values.push(parsed.value.name);
        }
        if (parsed.value.body !== undefined) {
          assignments.push('body = ?');
          values.push(parsed.value.body);
        }
        if (parsed.value.notes !== undefined) {
          assignments.push('notes = ?');
          values.push(parsed.value.notes);
        }
        assignments.push('updated_at = ?');
        values.push(now, params.value.id, c.var.userId);
        c.var.db.run(
          `UPDATE prompt_templates SET ${assignments.join(', ')} WHERE id = ? AND user_id = ?`,
          values,
        );
        return templateById(c.var.db, c.var.userId, params.value.id);
      })();
      if (!updated) return c.body(null, 404);
      return c.json(updated);
    } catch (error) {
      if (isUniqueConstraintError(error, 'prompt_templates')) return c.json({ error: 'name already used' }, 409);
      throw error;
    }
  })
  .delete('/prompts/templates/:id', (c) => {
    const params = parseParams(c, IdParam);
    if (!params.ok) return params.response;
    c.var.db.query('DELETE FROM prompt_templates WHERE id = ? AND user_id = ?').run(params.value.id, c.var.userId);
    return c.body(null, 204);
  })
  .put('/prompts/templates/order', async (c) => {
    const parsed = await parseOrder(c);
    if (!parsed.ok) return parsed.response;
    const result = reorderOwned(c.var.db, c.var.userId, 'prompt_templates', parsed.value.orderedIds);
    if (result !== 'ok') return reorderErrorResponse(c, result, 'templates');
    return c.json(promptLibrary(c.var.db, c.var.userId));
  })
  .post('/prompts/templates/draft', async (c) => {
    const parsed = await parseBody(c, DraftTemplateRequestSchema);
    if (!parsed.ok) return parsed.response;
    const { name, existingBody, description } = parsed.value;

    if (Buffer.byteLength(existingBody, 'utf8') > c.var.config.MAX_TEMPLATE_BODY_BYTES) {
      return c.json({ error: 'template body too large' }, 409);
    }

    const overview = libraryOverviewForUser(c.var.db, c.var.userId);

    const SAFE = "Couldn't draft the template. Please try again.";
    const logger = c.var.logger;
    const userId = c.var.userId;
    const resolved = c.var.text.resolve({ userId, task: 'template-draft', ...imageModelRouting(c.var.config, parsed.value.modelId, userId) });
    if (!resolved.ok) return c.json(textModelFailureBody(resolved.reason), 409);
    // SSE (not single-shot JSON): the upstream LLM call can outlive the
    // Cloudflare edge's ~100s idle cutoff, which would sever a plain-JSON
    // response with a silent 502.
    return runDraftSse(c, {
      resolved,
      eventPrefix: 'draft_template',
      label: 'draft template',
      safeError: SAFE,
      call: (provider, signal) => provider.draftTemplate(
        {
          name,
          existingBody,
          ...(description !== undefined ? { description } : {}),
          library: overview,
          maxBodyBytes: c.var.config.MAX_TEMPLATE_BODY_BYTES,
          ...(parsed.value.modelId ? { modelId: parsed.value.modelId } : {}),
          ...(resolved.effort === undefined ? {} : { reasoningEffort: resolved.effort }),
        },
        signal,
      ),
      onPayload: (payload, send) => {
        if (description !== undefined && payload.kind === 'clarify') {
          logger.warn(
            { event: 'draft_template_clarify_after_description', userId },
            'model re-asked for clarification despite a description',
          );
          send('error', { message: SAFE });
          return;
        }

        if (payload.kind === 'changes') {
          logger.info(
            {
              event: 'draft_template_rework',
              textModelId: resolved.model.id,
              userId,
              placed: payload.changes.length,
              unplaced: payload.unplaced.length,
              unplacedReasons: countUnplacedReasons(payload.unplaced),
            },
            'draft template rework placed',
          );
        }

        send('done', payload);
      },
    });
  });
