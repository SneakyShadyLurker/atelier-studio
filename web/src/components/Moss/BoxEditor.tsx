import { useRef, useState, type PointerEvent } from 'react';
import { type MossPlan, type Ratio } from '@atelier/shared';
import styles from './moss.module.css';

type Item = MossPlan['items'][number];
type Box = Item['bbox'];
const edges = ['Left', 'Top', 'Right', 'Bottom'] as const;
const bound = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(n)));

export function moveBox([x, y, right, bottom]: Box, dx: number, dy: number, resize: boolean): Box {
  if (resize) return [x, y, bound(right + dx, x + 1, 1000), bound(bottom + dy, y + 1, 1000)];
  const x0 = bound(x + dx, 0, 1000 - right + x);
  const y0 = bound(y + dy, 0, 1000 - bottom + y);
  return [x0, y0, x0 + right - x, y0 + bottom - y];
}

interface Drag {
  pointer: number;
  x: number;
  y: number;
  width: number;
  height: number;
  box: Box;
  index: number;
  resize: boolean;
}

interface Props {
  plan: MossPlan;
  ratio: Ratio;
  change: (plan: MossPlan) => void;
}

export function BoxEditor({ plan, ratio, change }: Props) {
  const [index, select] = useState(0);
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const item = plan.items[index];
  if (!item) return null;
  const [w, h] = ratio.split(':').map(Number);
  const aspect = (w ?? 1) / (h ?? 1);
  const identity = plan.subjects.find((s) => s.id === item.subjectId);
  const edit = (i: number, patch: Partial<Item>) => {
    change({ ...plan, items: plan.items.map((entry, pos) => pos === i ? { ...entry, ...patch } : entry) });
  };
  const begin = (e: PointerEvent<HTMLButtonElement>, i: number, box: Box) => {
    const rect = frame.current?.getBoundingClientRect();
    if (!rect?.width || !rect.height || !e.isPrimary || e.button !== 0) return;
    select(i);
    drag.current = {
      pointer: e.pointerId, x: e.clientX, y: e.clientY, width: rect.width, height: rect.height,
      box, index: i, resize: e.target instanceof Element && e.target.hasAttribute('data-resize'),
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (d?.pointer !== e.pointerId) return;
    edit(d.index, { bbox: moveBox(d.box, (e.clientX - d.x) * 1000 / d.width, (e.clientY - d.y) * 1000 / d.height, d.resize) });
  };
  return (
    <>
      <label className={styles.label}>Scene
        <textarea className={styles.control} rows={3} value={plan.summary} onChange={(e) => { change({ ...plan, summary: e.target.value }); }} />
      </label>
      <div className={styles.editor}>
        <div>
          <div className={styles.canvas} style={{ aspectRatio: aspect, maxWidth: `${aspect * 310}px` }} ref={frame}>
            {plan.items.map(({ bbox, label, subjectId }, i) => {
              const [x0, y0, x1, y1] = bbox;
              return (
                <button
                  type="button" className={styles.region} key={i}
                  style={{ left: `${x0 / 10}%`, top: `${y0 / 10}%`, width: `${(x1 - x0) / 10}%`, height: `${(y1 - y0) / 10}%` }}
                  aria-label={`Box ${i + 1}, ${subjectId ?? label}`} aria-pressed={i === index}
                  onClick={() => { select(i); }}
                  onPointerDown={(e) => { begin(e, i, bbox); }}
                  onPointerMove={move}
                  onLostPointerCapture={() => { drag.current = null; }}
                >
                  {i + 1}
                  <span className={styles.corner} data-resize="" />
                </button>
              );
            })}
          </div>
          <p className={styles.note}>Drag a box to move it or pull its lower right corner to resize it. Edges run from 0 to 1,000.</p>
        </div>
        <div className={styles.stack}>
          <label className={styles.label}>Selected box
            <select className={styles.control} value={index} onChange={(e) => { select(Number(e.target.value)); }}>
              {plan.items.map((entry, i) => (
                <option key={i} value={i}>{i + 1}. {entry.subjectId ?? entry.label}</option>
              ))}
            </select>
          </label>
          <div className={styles.edges}>
            {edges.map((name, i) => (
              <label key={name} className={styles.label}>{name}
                <input type="number" className={styles.control} min={0} max={1000} value={item.bbox[i]} onChange={(e) => {
                  const value = e.target.valueAsNumber;
                  const bbox: Box = [...item.bbox];
                  bbox[i] = Number.isFinite(value) ? bound(value, 0, 1000) : 0;
                  edit(index, { bbox });
                }} />
              </label>
            ))}
          </div>
          {identity && (
            <label className={styles.label}>Subject {identity.id} in every view
              <textarea rows={3} className={styles.control} value={identity.description} onChange={(e) => {
                const description = e.target.value;
                change({ ...plan, subjects: plan.subjects.map((s) => s.id === identity.id ? { ...s, description } : s) });
              }} />
            </label>
          )}
          <label className={styles.label}>Box description
            <textarea rows={3} className={styles.control} value={item.caption} onChange={(e) => { edit(index, { caption: e.target.value }); }} />
          </label>
          {item.text !== undefined && (
            <label className={styles.label}>Visible text
              <textarea rows={2} className={styles.control} value={item.text} onChange={(e) => { edit(index, { text: e.target.value }); }} />
            </label>
          )}
        </div>
      </div>
    </>
  );
}
