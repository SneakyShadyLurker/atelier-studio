// Centralized SQL predicates so listing/count queries that must agree on
// what "archive-visible" means cannot drift apart. Tile-grain, post-write
// (done/ext/mime/completed_at all populated), AFTER the user soft-archived
// the row. Any new query that lists or counts archived tiles MUST use this
// constant, not a hand-typed copy — the collection-archive-count and the
// archive-view filter previously had two copies and the comment block above
// the original was a tombstone for a real drift bug.
export const ARCHIVE_VISIBLE_PREDICATE = `
  tiles.archived_at IS NOT NULL
  AND tiles.status = 'done'
  AND tiles.ext IS NOT NULL
  AND tiles.mime IS NOT NULL
  AND tiles.completed_at IS NOT NULL`;

export interface BatchScopeFilter {
  /** `'null'` is the sentinel for "no collection" (matches GET /history & GET /archive). */
  collectionId?: string;
  pinned?: true;
}

/**
 * Builds the shared collection/pinned filter clauses for queries over `batches`.
 * Pass `tablePrefix` (e.g. `'batches.'` or `'b.'`) when the query joins other tables.
 */
export function batchScopeFilterClauses(
  scope: BatchScopeFilter,
  tablePrefix = '',
): { clauses: string[]; params: (string | number)[] } {
  const clauses: string[] = [];
  const params: (string | number)[] = [];
  if (scope.collectionId === 'null') {
    clauses.push(`${tablePrefix}collection_id IS NULL`);
  } else if (scope.collectionId !== undefined) {
    clauses.push(`${tablePrefix}collection_id = ?`);
    params.push(scope.collectionId);
  }
  if (scope.pinned === true) {
    clauses.push(`${tablePrefix}pinned = 1`);
  }
  return { clauses, params };
}
