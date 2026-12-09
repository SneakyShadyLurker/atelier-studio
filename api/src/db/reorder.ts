import type { Database } from 'bun:sqlite';

export type ReorderableTable = 'prompt_templates' | 'variable_lists' | 'collections';
export type CountableTable = ReorderableTable | 'tag_dimensions';

// Runtime allowlists for the interpolated table name. The TypeScript unions are
// the compile-time guard; these Sets make the no-injection invariant local and
// self-evident, so a future widening of the param type to `string` fails loudly
// here instead of silently opening an injection hole.
const REORDERABLE_TABLE_LIST: readonly ReorderableTable[] = [
  'prompt_templates',
  'variable_lists',
  'collections',
];

const REORDERABLE_TABLES: ReadonlySet<string> = new Set<ReorderableTable>(REORDERABLE_TABLE_LIST);

const COUNTABLE_TABLES: ReadonlySet<string> = new Set<CountableTable>([
  ...REORDERABLE_TABLE_LIST,
  'tag_dimensions',
]);

export function countOwnedRows(db: Database, userId: string, table: CountableTable): number {
  if (!COUNTABLE_TABLES.has(table)) throw new Error(`invalid countable table: ${JSON.stringify(table)}`);
  return db
    .query<{ count: number }, [string]>(`SELECT COUNT(*) AS count FROM ${table} WHERE user_id = ?`)
    .get(userId)?.count ?? 0;
}

export function nextOwnedSortOrder(db: Database, userId: string, table: ReorderableTable): number {
  if (!REORDERABLE_TABLES.has(table)) throw new Error(`invalid reorder table: ${JSON.stringify(table)}`);
  return db
    .query<{ sort_order: number }, [string]>(
      `SELECT COALESCE(MAX(sort_order), -1) + 1 AS sort_order FROM ${table} WHERE user_id = ?`,
    )
    .get(userId)?.sort_order ?? 0;
}

export function reorderOwned(
  db: Database,
  userId: string,
  table: ReorderableTable,
  orderedIds: readonly string[],
): 'ok' | 'duplicate' | 'mismatch' {
  if (!REORDERABLE_TABLES.has(table)) throw new Error(`invalid reorder table: ${JSON.stringify(table)}`);
  const unique = new Set(orderedIds);
  if (unique.size !== orderedIds.length) return 'duplicate';
  const result = db.transaction(() => {
    const owned = db.query<{ id: string }, [string]>(`SELECT id FROM ${table} WHERE user_id = ?`).all(userId);
    const ownedSet = new Set(owned.map((row) => row.id));
    if (ownedSet.size !== orderedIds.length) return 'mismatch' as const;
    for (const id of orderedIds) {
      if (!ownedSet.has(id)) return 'mismatch' as const;
    }
    const update = db.query(`UPDATE ${table} SET sort_order = ? WHERE id = ? AND user_id = ?`);
    orderedIds.forEach((id, index) => {
      update.run(index, id, userId);
    });
    return 'ok' as const;
  })();
  return result;
}
