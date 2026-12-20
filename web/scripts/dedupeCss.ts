/**
 * Cascade-safe CSS Modules deduplicator for production Vite builds.
 *
 * CSS Modules `composes:` causes shared modules (`buttons`, `field`, `surface`,
 * `dialog`, `menuShell`, `ManagedViewHeader`, etc.) to be emitted repeatedly
 * across a stylesheet. Keeping the LAST emission of each byte-identical
 * module-scoped top-level statement is strictly cascade-equivalent to the
 * un-deduped CSS: any earlier identical copy has equal specificity and strictly
 * lower source order, so its winning declarations are always superseded by the
 * later copy (whereas keeping the first copy would allow intervening rules —
 * e.g. a component's base rule emitted after another module's `composes:`
 * hoisted `@media` block — to override the kept rule).
 */

// Vite/PostCSS CSS Modules hash format: `._localName_5charHash_lineNumber`.
const CSS_MODULE_CLASS_RE = /\._[A-Za-z0-9_-]+_[a-z0-9]{5}_\d+\b/;

/**
 * Splits a CSS stylesheet into top-level statements (at-rules and rule sets),
 * preserving string literals, escapes, comments, and arbitrary brace nesting.
 */
export function splitCssStatements(css: string): string[] {
  const statements: string[] = [];
  const len = css.length;
  let start = 0;
  let depth = 0;
  let quote: '"' | "'" | null = null;
  let inComment = false;

  const pushSlice = (end: number) => {
    const slice = css.slice(start, end).trim();
    if (slice.length > 0) statements.push(slice);
    start = end;
  };

  for (let i = 0; i < len; i += 1) {
    const ch = css[i];
    const next = css[i + 1];

    if (inComment) {
      if (ch === '*' && next === '/') {
        inComment = false;
        i += 1;
      }
      continue;
    }

    if (quote !== null) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      inComment = true;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '{') {
      depth += 1;
      continue;
    }
    if (ch === '}') {
      if (depth > 0) depth -= 1;
      if (depth === 0) pushSlice(i + 1);
      continue;
    }
    if (ch === ';' && depth === 0) {
      pushSlice(i + 1);
    }
  }

  pushSlice(len);
  return statements;
}

/**
 * True when a top-level CSS statement contains at least one CSS-module hashed
 * class selector and is not an order-sensitive global directive (`@charset`,
 * `@import`, `@layer`, `@property`, `@font-face`).
 */
export function isDedupeEligibleStatement(statement: string): boolean {
  if (
    statement.startsWith('@charset')
    || statement.startsWith('@import')
    || statement.startsWith('@layer')
    || statement.startsWith('@property')
    || statement.startsWith('@font-face')
  ) {
    return false;
  }
  return CSS_MODULE_CLASS_RE.test(statement);
}

/**
 * Deduplicates exact repeated CSS-module-scoped top-level statements within a
 * single stylesheet by keeping the LAST occurrence of each duplicate.
 */
export function dedupeCssText(css: string): string {
  const statements = splitCssStatements(css);
  const localSeen = new Set<string>();
  const keptReversed: string[] = [];

  for (let i = statements.length - 1; i >= 0; i -= 1) {
    const statement = statements[i];
    if (statement === undefined) continue;
    if (!isDedupeEligibleStatement(statement)) {
      keptReversed.push(statement);
      continue;
    }
    if (localSeen.has(statement)) continue;
    localSeen.add(statement);
    keptReversed.push(statement);
  }

  keptReversed.reverse();
  return keptReversed.join('');
}
