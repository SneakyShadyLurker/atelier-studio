import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { AxisEvaluation } from '../../lib/promptResolver';
import type { WordPart } from '../../lib/sentence';
import { stepChoice } from '../../lib/wordChoice';
import styles from './Word.module.css';

interface Props {
  word: WordPart;
  active: boolean;
  expanded: boolean;
  eligible: () => readonly AxisEvaluation[];
  inspect: (on: boolean) => void;
  focusWord: (offset: number) => void;
  choose: (optionId: string | null) => void;
  open: (filter: string) => void;
}

interface Drag {
  id: number;
  startY: number;
  steps: number;
  values: readonly AxisEvaluation[];
  startId: string;
}

export function Word({ word, active, expanded, eligible, inspect, focusWord, choose, open }: Props) {
  const ref = useRef<HTMLSpanElement>(null);
  const drag = useRef<Drag | null>(null);
  const suppress = useRef(false);
  const wheel = useRef({ last: -Infinity, direction: 0, distance: 0, stepped: false });
  const position = word.list.options.findIndex(item => item.id === word.option.id) + 1;
  const max = word.list.options.length;

  // The side a new value comes from. Zero: chosen in the list, or first paint.
  const [turn, setTurn] = useState(0);
  function step(delta: number) {
    setTurn(delta);
    const option = stepChoice(eligible(), word.option.id, delta);
    if (option) choose(option.id);
  }

  // A passive React wheel handler cannot consume a focused reel's momentum.
  // Leave native scrolling and pinch zoom alone everywhere else.
  useLayoutEffect(() => {
    const target = ref.current;
    if (!target || expanded) return;
    function turn(event: WheelEvent) {
      if (event.ctrlKey || event.metaKey || document.activeElement !== target
        || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();
      const session = wheel.current;
      const direction = Math.sign(event.deltaY);
      if (direction !== session.direction || event.timeStamp - session.last > 130) {
        session.direction = direction;
        session.stepped = false;
        session.distance = 0;
      }
      session.last = event.timeStamp;
      session.distance += Math.abs(event.deltaY) * (event.deltaMode ? 30 : 1);
      if (session.stepped || session.distance < 12) return;
      session.stepped = true;
      step(direction);
    }
    target.addEventListener('wheel', turn, { passive: false });
    return () => { target.removeEventListener('wheel', turn); };
  });

  function down(event: PointerEvent<HTMLSpanElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    suppress.current = false;
    if (event.pointerType === 'touch') return;
    event.currentTarget.focus({ preventScroll: true });
    drag.current = {
      id: event.pointerId, startY: event.clientY, steps: 0,
      values: eligible(), startId: word.option.id,
    };
    if (event.isTrusted) event.currentTarget.setPointerCapture(event.pointerId);
  }
  function move(event: PointerEvent<HTMLSpanElement>) {
    const held = drag.current;
    if (event.pointerId !== held?.id) return;
    const dy = held.startY - event.clientY;
    const steps = Math.sign(dy) * Math.floor((Math.abs(dy) + 12) / 24);
    if (steps === held.steps) return;
    const before = held.steps;
    held.steps = steps;
    suppress.current = true;
    setTurn(steps - before);
    const option = stepChoice(held.values, held.startId, steps);
    if (option) choose(option.id);
  }
  function key(event: KeyboardEvent<HTMLSpanElement>) {
    if (event.altKey || event.metaKey || event.ctrlKey || event.nativeEvent.isComposing) return;
    switch (event.key) {
      case 'ArrowUp': step(-1); break;
      case 'ArrowDown': step(1); break;
      case 'ArrowLeft': focusWord(-1); break;
      case 'ArrowRight': focusWord(1); break;
      case ' ': if (!event.repeat) choose(word.locked ? null : word.option.id); break;
      case 'Enter': if (!event.repeat) open(''); break;
      default:
        if (event.key.length !== 1) return;
        open(event.key);
    }
    event.preventDefault();
    event.stopPropagation();
  }
  return <span ref={ref} className={styles.word} tabIndex={active ? 0 : -1} role="spinbutton"
    data-axis-trigger="" data-word={word.address.index} data-short={word.text.length < 7 || undefined}
    aria-label={word.list.name} aria-valuenow={position} aria-valuemin={1} aria-valuemax={max}
    aria-valuetext={word.text + ', ' + String(position) + ' of ' + String(max) + (word.locked ? ', locked' : ', unlocked')}
    aria-haspopup="dialog" aria-expanded={expanded}
    onKeyDown={key} onFocus={() => { inspect(true); }} onBlur={() => { inspect(false); }}
    onPointerEnter={event => { if (event.pointerType !== 'touch') inspect(true); }}
    onPointerLeave={event => { if (document.activeElement !== event.currentTarget) inspect(false); }}
    onPointerDown={down} onPointerMove={move}
    onPointerCancel={() => { drag.current = null; }}
    onPointerUp={() => { drag.current = null; }}
    onLostPointerCapture={() => { drag.current = null; }}
    onClick={event => {
      event.stopPropagation();
      if (!suppress.current || event.detail === 0) open('');
      suppress.current = false;
    }}>
    <span key={word.option.id} data-turn={turn < 0 ? 'up' : turn > 0 ? 'down' : undefined}>{word.text}</span>
  </span>;
}
