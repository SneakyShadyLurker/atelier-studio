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
  private end: Pick<ReaderPosition, 'view' | 'q'> | null = null;

  save(position: ReaderPosition | null) {
    this.pending = position;
    this.end = null;
  }

  saveEnd(view: AppView, q: string) {
    this.pending = null;
    this.end = { view, q };
  }

  atEnd(view: AppView, q: string) {
    return this.end !== null && appViewEquals(this.end.view, view) && this.end.q.trim() === q.trim();
  }

  peek(view: AppView, q: string) {
    const p = this.pending;
    return p && appViewEquals(p.view, view) && p.q.trim() === q.trim() ? p : null;
  }

  take(view: AppView, q: string) {
    const position = this.peek(view, q);
    this.save(null);
    return position;
  }
}
