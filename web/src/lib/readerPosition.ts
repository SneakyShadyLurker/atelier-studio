import { appViewEquals, type AppView } from '../store/atelier';

export interface ReaderPosition {
  view: AppView;
  q: string;
  batchId: string;
  tileId: string;
  /** Distance from the top of the scroller to the picture, in CSS pixels. */
  top: number;
}

/** One handoff per shell change, owned by the mounted studio. A different
 * scope or search discards it, even if the reader later returns there. */
export class ReaderHandoff {
  private pending: ReaderPosition | null = null;

  save(position: ReaderPosition | null) {
    this.pending = position;
  }

  peek(view: AppView, q: string) {
    const p = this.pending;
    return p && appViewEquals(p.view, view) && p.q.trim() === q.trim() ? p : null;
  }

  take(view: AppView, q: string) {
    const position = this.peek(view, q);
    this.pending = null;
    return position;
  }
}
