// Tag-coherence conflict rule shared by the web resolver (string ids) and the
// api SAT checks (snapshot indexes): expanded exclusions block matching
// requirements, two non-empty requirement sets conflict only when disjoint,
// and untagged on a dimension is a wildcard. Callers expand tag hierarchies
// before grouping; this module only applies the per-dimension predicate.

export interface DimensionPolaritySets<K> {
  readonly require?: ReadonlySet<K> | undefined;
  readonly exclude?: ReadonlySet<K> | undefined;
}

export interface TagsByDimension<K> {
  readonly require: ReadonlyMap<K, ReadonlySet<K>>;
  readonly exclude: ReadonlyMap<K, ReadonlySet<K>>;
}

/**
 * Cross-subject pairs are unconstrained: two occurrences with differing
 * non-null subjects never coerce coherence. A null subject (scene-level)
 * bridges to every subject, so it is always checked.
 */
export function subjectsCohere(a: number | null, b: number | null): boolean {
  if (a === null || b === null) return true;
  return a === b;
}

/** Cycle-safe ancestor closure walk (returns self followed by ancestors). */
function walkAncestors<K>(key: K, parentByKey: ReadonlyMap<K, K | null | undefined>): K[] {
  const closure: K[] = [];
  const seen = new Set<K>();
  let current: K | null | undefined = key;
  while (current !== undefined && current !== null && !seen.has(current)) {
    seen.add(current);
    closure.push(current);
    current = parentByKey.get(current);
  }
  return closure;
}

/** Precomputes cycle-safe ancestor closures for every key in `keys`. */
export function buildAncestorClosure<K>(
  keys: Iterable<K>,
  parentByKey: ReadonlyMap<K, K | null | undefined>,
): Map<K, readonly K[]> {
  const closureByKey = new Map<K, readonly K[]>();
  for (const key of keys) {
    closureByKey.set(key, walkAncestors(key, parentByKey));
  }
  return closureByKey;
}

/** Lazily memoizes cycle-safe ancestor sets for a parent map. */
export function createAncestorIndex<K>(
  parentByKey: ReadonlyMap<K, K | null | undefined>,
): (key: K) => ReadonlySet<K> {
  const cache = new Map<K, ReadonlySet<K>>();
  return (key) => {
    const known = cache.get(key);
    if (known) return known;
    const ancestors = new Set<K>(walkAncestors(key, parentByKey));
    cache.set(key, ancestors);
    return ancestors;
  };
}

/** Expands a list of tag keys with their precomputed ancestor closures, preserving first-seen order. */
export function expandTagsWithAncestors<K>(
  tags: Iterable<K>,
  closureByKey: ReadonlyMap<K, readonly K[]>,
): K[] {
  const seen = new Set<K>();
  for (const tag of tags) {
    const closure = closureByKey.get(tag);
    if (closure) {
      for (const ancestor of closure) seen.add(ancestor);
    } else {
      seen.add(tag);
    }
  }
  return [...seen];
}

/** Groups tag keys by their dimension; tags with no known dimension are dropped. */
export function groupTagsByDimension<K>(tags: Iterable<K>, tagToDimension: ReadonlyMap<K, K>): Map<K, Set<K>> {
  const grouped = new Map<K, Set<K>>();
  for (const tag of tags) {
    const dimension = tagToDimension.get(tag);
    if (dimension === undefined) continue;
    const existing = grouped.get(dimension);
    if (existing === undefined) grouped.set(dimension, new Set([tag]));
    else existing.add(tag);
  }
  return grouped;
}

function intersects<K>(a: ReadonlySet<K> | undefined, b: ReadonlySet<K> | undefined): boolean {
  if (!a || !b) return false;
  for (const key of a) {
    if (b.has(key)) return true;
  }
  return false;
}

/** Single-dimension conflict predicate: exclusions block requirements; non-empty disjoint requirements conflict. */
export function dimensionTagsConflict<K>(a: DimensionPolaritySets<K>, b: DimensionPolaritySets<K>): boolean {
  if (intersects(a.exclude, b.require) || intersects(b.exclude, a.require)) return true;
  return Boolean(a.require && a.require.size > 0 && b.require && b.require.size > 0 && !intersects(a.require, b.require));
}

/** Yields every dimension on which `a` and `b` conflict, in first-seen order. */
export function* conflictingDimensions<K>(a: TagsByDimension<K>, b: TagsByDimension<K>): Generator<K> {
  const dimensions = new Set([...a.require.keys(), ...a.exclude.keys(), ...b.require.keys(), ...b.exclude.keys()]);
  for (const dimension of dimensions) {
    if (dimensionTagsConflict(
      { require: a.require.get(dimension), exclude: a.exclude.get(dimension) },
      { require: b.require.get(dimension), exclude: b.exclude.get(dimension) },
    )) {
      yield dimension;
    }
  }
}
