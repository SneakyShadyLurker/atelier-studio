export type DeskSource = 'front' | 'draft';

export type DeskEvent =
  | 'manual' | 'arrival' | 'following'
  | 'edit' | 'roll' | 'setting' | 'attach' | 'use-prompt' | 'generate' | 'undo';

// Keep the reader's intent separate from the position of the moving strip.
// Front can refer to the empty frame, in which case both show the draft.
export function deskSource(source: DeskSource, event: DeskEvent): DeskSource {
  switch (event) {
    case 'manual': return 'front';
    case 'arrival':
    case 'following': return source;
    case 'edit':
    case 'roll':
    case 'setting':
    case 'attach':
    case 'use-prompt':
    case 'generate':
    case 'undo': return 'draft';
  }
}

// Never retarget a press from one batch to a different batch. A stale
// draft is also checked by commitRoll against the live prompt and roll.
export interface DeskPress<T> {
  readonly pointer: number;
  readonly value: T;
}

export function takePress<T>(press: DeskPress<T> | null, pointer: number | null, live: T): T | null {
  if (pointer === null || !press) return live;
  return press.pointer === pointer ? press.value : null;
}
