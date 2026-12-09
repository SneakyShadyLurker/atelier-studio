import type { Context } from 'hono';
import type {
  DimensionTag,
  PromptLibraryResponse,
  PromptTemplate,
  TagDimension,
  TemplateConflict,
  VariableList,
  VariableOption,
} from '@atelier/shared';
import type { Database } from 'bun:sqlite';
import { countOwnedRows, nextOwnedSortOrder } from '../../db/reorder';
import type {
  DimensionTagRow,
  PromptTemplateRow,
  TagDimensionRow,
  VariableListRow,
  VariableOptionRow,
} from '../../db/types';
import { getOrCreateUserCacheScope } from '../../db/users';
import { textFailureToSseError } from '../../lifecycle/llm-error';
import { withLlmSlot } from '../../lifecycle/withLlmSlot';
import { draftPool } from '../../orchestrator/llmAdmission';
import { diagnoseTemplateConflicts } from '../../prompts/diagnoseTemplateConflicts';
import type { RawBundle } from '../../prompts/inferTypes';
import { snapshotHash, templatesDigest, type toLibrarySnapshot } from '../../prompts/librarySnapshot';
import { InvalidTagMutationError } from '../../prompts/tagHierarchy';
import { extractDistinctListNames } from '../../prompts/templateRefs';
import type { DraftFailure } from '../../providers/text/featureHelpers';
import { textProviderForResolved } from '../../providers/textRouting';
import { draftRouteTimeoutMs } from '../../providers/text/textBudgets';
import type { ResolvedTextModelOk } from '../../routing/textModelResolver';
import type { AppEnv } from '../../server-env';
import { parseBody } from '../_http';
import { OrderBody } from '../prompts.schema';

// Shared row mappers, query helpers, and the limit-error type for the prompt
// library sub-routers (templates / lists / dimensions / infer).

export type PromptDb = AppEnv['Variables']['db'];

interface VariableOptionJoinedRow extends VariableOptionRow {
  tag_id: string | null;
  tag_sort_order: number | null;
  polarity: 'require' | 'exclude' | null;
}

interface MutableVariableOption {
  id: string;
  listId: string;
  value: string;
  tagIds: string[];
  excludeTagIds: string[];
  sortOrder: number;
  weight: number;
}

export class PromptLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PromptLimitError';
  }
}

export async function parseOrder(c: Context<AppEnv>): Promise<
  | { ok: true; value: { orderedIds: string[] } }
  | { ok: false; response: Response }
> {
  return parseBody(c, OrderBody);
}

export function promptLibrary(db: PromptDb, userId: string): PromptLibraryResponse {
  return {
    templates: listTemplates(db, userId),
    variableLists: listVariableLists(db, userId),
    dimensions: listDimensions(db, userId),
  };
}

/**
 * Version of the `GET /api/prompts` response shape. The revision counter only
 * moves when a library row changes, so without this a deploy that adds or
 * renames a response field would keep answering 304 and browsers would keep
 * their cached pre-deploy body. Bump it with every change to what
 * `promptLibrary` returns; a test pins the shape to this number.
 */
export const PROMPT_LIBRARY_WIRE_VERSION = 1;

export function promptLibraryRevisionTag(db: PromptDb, userId: string): string {
  const revision =
    db
      .query<{ revision: number }, [string]>(
        `SELECT revision
           FROM prompt_library_revisions
          WHERE user_id = ?`,
      )
      .get(userId)?.revision ?? 0;
  return `v${PROMPT_LIBRARY_WIRE_VERSION}:${getOrCreateUserCacheScope(db, userId)}:${revision.toString(16).padStart(16, '0')}`;
}

function listTemplates(db: PromptDb, userId: string): PromptTemplate[] {
  const rows = db
    .query<PromptTemplateRow, [string]>(
      `SELECT id, user_id, name, body, notes, sort_order, created_at, updated_at
         FROM prompt_templates
        WHERE user_id = ?
        ORDER BY sort_order ASC, name ASC`,
    )
    .all(userId);
  return rows.map(toPublicTemplate);
}

export function templateById(db: PromptDb, userId: string, id: string): PromptTemplate | null {
  const row = db
    .query<PromptTemplateRow, [string, string]>(
      `SELECT id, user_id, name, body, notes, sort_order, created_at, updated_at
         FROM prompt_templates
        WHERE id = ? AND user_id = ?`,
    )
    .get(id, userId);
  return row ? toPublicTemplate(row) : null;
}

function listVariableLists(db: PromptDb, userId: string): VariableList[] {
  const lists = db
    .query<VariableListRow, [string]>(
      `SELECT id, user_id, name, sort_order, created_at, updated_at
         FROM variable_lists
        WHERE user_id = ?
        ORDER BY sort_order ASC, name ASC`,
    )
    .all(userId);
  const optionsByList = optionsGroupedByList(db, userId);
  return lists.map((row) => toPublicList(row, optionsByList.get(row.id) ?? []));
}

export function existsList(db: PromptDb, userId: string, id: string): boolean {
  const row = db
    .query<{ one: number }, [string, string]>(
      `SELECT 1 AS one FROM variable_lists WHERE id = ? AND user_id = ? LIMIT 1`,
    )
    .get(id, userId);
  return row !== null;
}

export function listById(db: PromptDb, userId: string, id: string): VariableList | null {
  const row = db
    .query<VariableListRow, [string, string]>(
      `SELECT id, user_id, name, sort_order, created_at, updated_at
         FROM variable_lists
        WHERE id = ? AND user_id = ?`,
    )
    .get(id, userId);
  if (!row) return null;
  return toPublicList(row, optionsForList(db, userId, row.id));
}

// One LEFT JOIN shape for every option reader; callers append the WHERE and
// ORDER BY. Binds the user id for the dimension_tags scope first.
const OPTION_JOIN_SQL = `SELECT o.id, o.user_id, o.list_id, o.value, o.sort_order, o.weight, o.created_at,
              dt.id AS tag_id, dt.sort_order AS tag_sort_order, ot.polarity
         FROM variable_options o
         LEFT JOIN option_tags ot ON ot.option_id = o.id
         LEFT JOIN dimension_tags dt ON dt.id = ot.tag_id AND dt.user_id = ?`;

function optionsForList(db: PromptDb, userId: string, listId: string): VariableOption[] {
  const rows = db
    .query<VariableOptionJoinedRow, [string, string, string]>(
      `${OPTION_JOIN_SQL}
        WHERE o.user_id = ? AND o.list_id = ?
        ORDER BY o.sort_order ASC, o.value ASC, dt.sort_order ASC, ot.tag_id ASC`,
    )
    .all(userId, userId, listId);
  return collectOptions(rows);
}

// Rows arrive ordered by list, then by the per-list order, and collectOptions
// keeps first-seen order, so each group keeps its list's option order.
function optionsGroupedByList(db: PromptDb, userId: string): Map<string, VariableOption[]> {
  const rows = db
    .query<VariableOptionJoinedRow, [string, string]>(
      `${OPTION_JOIN_SQL}
        WHERE o.user_id = ?
        ORDER BY o.list_id ASC, o.sort_order ASC, o.value ASC, dt.sort_order ASC, ot.tag_id ASC`,
    )
    .all(userId, userId);
  return Map.groupBy(collectOptions(rows), (option) => option.listId);
}

// Folds joined option/tag rows into options in first-seen order; each tag
// lands in `tagIds` or `excludeTagIds` by its polarity.
function collectOptions(rows: readonly VariableOptionJoinedRow[]): VariableOption[] {
  const options = new Map<string, MutableVariableOption>();
  for (const row of rows) {
    let option = options.get(row.id);
    if (!option) {
      option = {
        id: row.id,
        listId: row.list_id,
        value: row.value,
        tagIds: [],
        excludeTagIds: [],
        sortOrder: row.sort_order,
        weight: row.weight,
      };
      options.set(row.id, option);
    }
    if (row.tag_id) (row.polarity === 'exclude' ? option.excludeTagIds : option.tagIds).push(row.tag_id);
  }
  return [...options.values()].map(toPublicOption);
}

function toPublicOption(option: MutableVariableOption): VariableOption {
  return {
    id: option.id,
    listId: option.listId,
    value: option.value,
    tagIds: option.tagIds,
    ...(option.excludeTagIds.length === 0 ? {} : { excludeTagIds: option.excludeTagIds }),
    sortOrder: option.sortOrder,
    weight: option.weight,
  };
}

function listDimensions(db: PromptDb, userId: string): TagDimension[] {
  const dimensions = db
    .query<TagDimensionRow, [string]>(
      `SELECT id, user_id, name, description, created_at
         FROM tag_dimensions
        WHERE user_id = ?
        ORDER BY name ASC`,
    )
    .all(userId);
  const tagsByDimension = tagsGroupedByDimension(db, userId);
  return dimensions.map((row) => toPublicDimension(row, tagsByDimension.get(row.id) ?? []));
}

export function existsDimension(db: PromptDb, userId: string, id: string): boolean {
  const row = db
    .query<{ one: number }, [string, string]>(
      `SELECT 1 AS one FROM tag_dimensions WHERE id = ? AND user_id = ? LIMIT 1`,
    )
    .get(id, userId);
  return row !== null;
}

export function dimensionById(db: PromptDb, userId: string, id: string): TagDimension | null {
  const row = db
    .query<TagDimensionRow, [string, string]>(
      `SELECT id, user_id, name, description, created_at
         FROM tag_dimensions
        WHERE id = ? AND user_id = ?`,
    )
    .get(id, userId);
  if (!row) return null;
  return toPublicDimension(row, tagsForDimension(db, userId, row.id));
}

function tagsForDimension(db: PromptDb, userId: string, dimensionId: string): DimensionTag[] {
  const rows = db
    .query<DimensionTagRow, [string, string]>(
      `SELECT id, user_id, dimension_id, label, sort_order, parent_id
         FROM dimension_tags
        WHERE user_id = ? AND dimension_id = ?
        ORDER BY sort_order ASC, label ASC`,
    )
    .all(userId, dimensionId);
  return rows.map(toPublicTag);
}

function tagsGroupedByDimension(db: PromptDb, userId: string): Map<string, DimensionTag[]> {
  const rows = db
    .query<DimensionTagRow, [string]>(
      `SELECT dt.id, dt.user_id, dt.dimension_id, dt.label, dt.sort_order, dt.parent_id
         FROM dimension_tags dt
         JOIN tag_dimensions td ON td.id = dt.dimension_id AND td.user_id = dt.user_id
        WHERE dt.user_id = ?
        ORDER BY dt.dimension_id ASC, dt.sort_order ASC, dt.label ASC`,
    )
    .all(userId);
  const grouped = new Map<string, DimensionTag[]>();
  for (const row of rows) {
    const current = grouped.get(row.dimension_id) ?? [];
    current.push(toPublicTag(row));
    grouped.set(row.dimension_id, current);
  }
  return grouped;
}

function toPublicTemplate(row: PromptTemplateRow): PromptTemplate {
  return {
    id: row.id,
    name: row.name,
    body: row.body,
    ...(row.notes === null ? {} : { notes: row.notes }),
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toPublicList(row: VariableListRow, options: readonly VariableOption[]): VariableList {
  return {
    id: row.id,
    name: row.name,
    options,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toPublicDimension(row: TagDimensionRow, tags: readonly DimensionTag[]): TagDimension {
  return {
    id: row.id,
    name: row.name,
    ...(row.description === null ? {} : { description: row.description }),
    tags,
  };
}

function toPublicTag(row: DimensionTagRow): DimensionTag {
  return {
    id: row.id,
    dimensionId: row.dimension_id,
    label: row.label,
    sortOrder: row.sort_order,
    ...(row.parent_id === null ? {} : { parentId: row.parent_id }),
  };
}

export function countRows(
  db: Database,
  table: 'prompt_templates' | 'variable_lists' | 'tag_dimensions',
  userId: string,
): number {
  return countOwnedRows(db, userId, table);
}

export function nextSortOrder(
  db: Database,
  table: 'prompt_templates' | 'variable_lists',
  userId: string,
): number {
  return nextOwnedSortOrder(db, userId, table);
}

type LiveLibrarySnapshot = ReturnType<typeof toLibrarySnapshot>;

/** Checks that a live library snapshot and template set still match a stored proposal. */
export function checkProposalFreshness(
  lib: PromptLibraryResponse,
  liveSnap: LiveLibrarySnapshot,
  proposal: { readonly baseSnapshotHash: string; readonly baseTemplateHash: string },
  staleSuffix = ' since analysis',
): string | null {
  if (snapshotHash(liveSnap) !== proposal.baseSnapshotHash) {
    return `library changed${staleSuffix} -- re-run AI`;
  }
  if (templatesDigest(lib.templates) !== proposal.baseTemplateHash) {
    return `templates changed${staleSuffix} -- re-run AI`;
  }
  return null;
}

export function templateListInputs(
  templates: readonly PromptTemplate[],
): { name: string; body: string; lists: string[] }[] {
  return templates.map((t) => ({ name: t.name, body: t.body, lists: extractDistinctListNames(t.body) }));
}

export function diagnoseProposalSelection(
  chosen: readonly RawBundle[],
  liveSnap: LiveLibrarySnapshot,
  templates: readonly PromptTemplate[],
): { ok: true; conflicts: TemplateConflict[] } | { ok: false; error: string } {
  try {
    return { ok: true, conflicts: diagnoseTemplateConflicts(chosen, liveSnap, templateListInputs(templates)) };
  } catch (error) {
    if (error instanceof InvalidTagMutationError) return { ok: false, error: error.message };
    throw error;
  }
}

export function countUnplacedReasons<R extends string>(
  items: readonly { readonly reason: R }[],
): Partial<Record<R, number>> {
  const counts: Partial<Record<R, number>> = {};
  for (const { reason } of items) counts[reason] = (counts[reason] ?? 0) + 1;
  return counts;
}

type DraftOutcome<TPayload> =
  | { readonly type: 'ok'; readonly payload: TPayload }
  | DraftFailure;

/** Shared SSE admission, timeout, failure logging, and error framing for template/list drafts. */
export function runDraftSse<TPayload>(
  c: Context<AppEnv>,
  options: {
    readonly resolved: ResolvedTextModelOk;
    readonly eventPrefix: 'draft_template' | 'draft_list';
    readonly label: 'draft template' | 'draft list';
    readonly safeError: string;
    readonly shortCircuit?: (send: (event: string, data: unknown) => void) => boolean;
    readonly call: (provider: ReturnType<typeof textProviderForResolved>, signal: AbortSignal) => Promise<DraftOutcome<TPayload>>;
    readonly onPayload: (payload: TPayload, send: (event: string, data: unknown) => void) => void;
  },
): Response {
  const { resolved, eventPrefix, label, safeError, shortCircuit, call, onPayload } = options;
  const userId = c.var.userId;
  const logger = c.var.logger;
  const timeoutMs = draftRouteTimeoutMs(resolved.model.latencyProfile, c.var.config);
  return withLlmSlot(c, draftPool, userId, 30, () => {
    const provider = textProviderForResolved(c.var.config, c.var.text, resolved.model);
    return {
      timeoutMs,
      disconnect: c.req.raw.signal,
      run: async ({ send, signal, timedOut, clientDisconnected }) => {
        if (shortCircuit?.(send)) return;
        let result: DraftOutcome<TPayload>;
        try {
          result = await call(provider, signal);
        } catch (error) {
          if (clientDisconnected()) return;
          if (timedOut()) {
            logger.warn({ event: `${eventPrefix}_timeout`, timeoutMs, userId }, `${label} timed out`);
          } else {
            logger.error({ err: error, event: `${eventPrefix}_crash`, userId }, `${label} crashed`);
          }
          send('error', textFailureToSseError(null, safeError));
          return;
        }

        if (result.type === 'failed') {
          logger.warn(
            {
              event: `${eventPrefix}_upstream_error`,
              textModelId: resolved.model.id,
              failureKind: result.kind,
              status: result.status,
              userId,
            },
            `${label} failed`,
          );
          send('error', textFailureToSseError(result, safeError));
          return;
        }

        onPayload(result.payload, send);
      },
    };
  });
}

export function ownedTagIds(db: Database, userId: string, tagIds: readonly string[]): boolean {
  if (tagIds.length === 0) return true;
  const placeholders = tagIds.map(() => '?').join(', ');
  const rows = db
    .query<{ id: string }, string[]>(
      `SELECT id FROM dimension_tags WHERE user_id = ? AND id IN (${placeholders})`,
    )
    .all(userId, ...tagIds);
  return rows.length === tagIds.length;
}

export function tagParentIndex(db: Database, userId: string): ReadonlyMap<string, string | null> {
  const rows = db
    .query<{ id: string; parent_id: string | null }, [string]>(
      'SELECT id, parent_id FROM dimension_tags WHERE user_id = ?',
    )
    .all(userId);
  return new Map(rows.map((row) => [row.id, row.parent_id]));
}

export { tagSetsOverlapThroughAncestors } from '../../prompts/tagHierarchy';

export { isUniqueConstraintError } from '../../db/constraints';
