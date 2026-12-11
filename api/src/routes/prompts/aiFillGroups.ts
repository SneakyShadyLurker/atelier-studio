/**
 * Partitions prepared ai-fill batch items into contiguous call groups across a
 * provider's available background slots.
 *
 * With no limit (`null`), fewer than two slots, or a single item, returns one
 * group containing every item. Otherwise returns `min(items.length, slots)`
 * contiguous groups in request order whose sizes differ by at most one, with
 * larger groups first.
 */
export function partitionAiFillBatch<T>(
  items: readonly T[],
  backgroundSlots: number | null,
): T[][] {
  if (items.length === 0) return [];
  const slots = backgroundSlots === null || Number.isNaN(backgroundSlots)
    ? null
    : Math.floor(backgroundSlots);
  if (slots === null || slots < 2 || items.length === 1) {
    return [items.slice()];
  }

  const groupCount = Math.min(items.length, slots);
  const baseSize = Math.floor(items.length / groupCount);
  const remainder = items.length % groupCount;
  const groups: T[][] = [];
  let offset = 0;
  for (let i = 0; i < groupCount; i += 1) {
    const size = baseSize + (i < remainder ? 1 : 0);
    groups.push(items.slice(offset, offset + size));
    offset += size;
  }
  return groups;
}
