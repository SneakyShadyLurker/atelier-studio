import type { ListChange, UnplacedListChange } from '@atelier/shared';

export type ListReviewMode = 'extend' | 'rework';

/** One non-blank editor row as the request carried it: its key, trimmed value and weight. */
export interface ListBaseRow {
  readonly key: string;
  readonly value: string;
  readonly weight: number;
}

export interface ListReview {
  /** Add options or Rework: the mode "Rework again" reopens on. */
  readonly mode: ListReviewMode;
  readonly base: readonly ListBaseRow[];
  readonly changes: readonly ListChange[];
  readonly unplaced: readonly UnplacedListChange[];
  readonly summary: string | null;
  /** The instructions the draft was asked with ('' when left blank); prefill for "Rework again". */
  readonly instructions: string;
  /** Ids of rejected changes, ascending, without duplicates. */
  readonly rejected: readonly number[];
}

/** The review against rows whose saved keys a save just settled (spec R5.9). */
export function remapReviewKeys(review: ListReview, keys: ReadonlyMap<string, string>): ListReview {
  if (!review.base.some((row) => keys.has(row.key))) return review;
  return {
    ...review,
    base: review.base.map((row) => {
      const key = keys.get(row.key);
      return key === undefined ? row : { ...row, key };
    }),
  };
}
