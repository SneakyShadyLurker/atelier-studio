/**
 * Reorders `items` to match `orderedIds` when every item id is present in
 * `orderedIds` (preserving exact count); otherwise returns `null`.
 */
export function reorderByIds<T extends { readonly id: string }>(
  items: readonly T[],
  orderedIds: readonly string[],
): T[] | null {
  const byId = new Map(items.map((item) => [item.id, item]));
  const ordered = orderedIds.flatMap((id) => {
    const item = byId.get(id);
    return item ? [item] : [];
  });
  return ordered.length === items.length ? ordered : null;
}
