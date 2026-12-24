import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { PromptLibraryResponse } from '@atelier/shared';
import { stepChoice, evaluateWord, chooseWord } from '../../lib/wordChoice';
import type { ShownSentence } from '../../lib/commitRoll';
import type { WordPart } from '../../lib/sentence';
import type { SentenceRoll } from '../../lib/wordLocks';
import { stopFollowing } from '../strip/useStripFollow';
import { Word } from './Word';
import { WordIndex, type WordCursor } from './WordIndex';
import { useVisibleWords } from './useVisibleWords';
import { cut } from '../scene/cuts';
import { WordMenu } from './WordMenu';
import styles from './Word.module.css';

interface Props {
  pictured?: boolean;
  shown: ShownSentence;
  library: PromptLibraryResponse;
  leadLength: number;
  preview: HTMLElement | null;
  change: (roll: SentenceRoll) => void;
  leadClass: string | undefined;
  restClass: string | undefined;
}

export function Words({ pictured, shown, library, leadLength, preview, change, leadClass, restClass }: Props) {
  const { sentence, roll } = shown;
  const [roving, setRoving] = useState<number | null>(null);
  const [hot, setHot] = useState<number | null>(null);
  const [held, setHeld] = useState<{ index: number; inLead: boolean } | null>(null);
  const [open, setOpen] = useState<{ index: number; filter: string } | null>(null);
  const group = useRef<HTMLSpanElement>(null);
  const anchor = useRef<HTMLElement>(null);
  const words = sentence.parts.filter((part): part is WordPart => part.kind === 'word');
  const all = useRef<HTMLButtonElement>(null);
  // Its label and its line are both split at the button's place on the wall.
  const placeAll = useCallback((node: HTMLButtonElement | null) => {
    all.current = node;
    const release = cut(node);
    return () => {
      all.current = null;
      release?.();
    };
  }, []);
  const [cursor, setCursor] = useState<WordCursor | null>(null);
  const hidden = useVisibleWords(group, sentence);
  const visible = words.filter(word => !hidden.includes(word.address.index));
  const current = visible.find(word => word.address.index === roving) ?? visible[0];
  const showIndex = words.length > 0 && (!!cursor || visible.length < words.length);
  const label = 'All ' + String(words.length) + (words.length === 1 ? ' word' : ' words');
  const menu = words.find(word => word.address.index === open?.index);
  const inspected = words.find(word => word.address.index === hot);
  function node(index: number) {
    return group.current?.querySelector<HTMLElement>('[data-word="' + String(index) + '"]') ?? null;
  }
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && group.current?.contains(focused)
      && hidden.includes(Number(focused.dataset.word))) all.current?.focus({ preventScroll: true });
  }, [hidden, open]);
  function focusWord(word: WordPart, offset: number) {
    const index = visible.indexOf(word) + offset;
    const next = showIndex ? visible[index] : visible[(index + visible.length) % visible.length];
    (next ? node(next.address.index) : all.current)?.focus({ preventScroll: true });
  }
  function showWords() {
    if (pictured) stopFollowing();
    anchor.current = all.current;
    setCursor({ index: hidden[0] ?? 0, query: '' });
  }
  function back() {
    if (!cursor || !menu) return;
    const needle = cursor.query.trim().toLowerCase();
    const matches = (menu.list.name + ' ' + menu.text).toLowerCase().includes(needle);
    setCursor({ index: menu.address.index, query: matches ? cursor.query : '' });
    setOpen(null);
  }
  function choose(word: WordPart, id: string | null) {
    const next = chooseWord(roll, sentence, word, id, library);
    if (next !== roll) change(next);
  }
  function reveal(word: WordPart, filter: string) {
    if (pictured) stopFollowing();
    const index = word.address.index;
    anchor.current = node(index);
    setRoving(index);
    setOpen({ index, filter });
  }
  const lead: ReactNode[] = [];
  const rest: ReactNode[] = [];
  // Keep adjacent punctuation on the same line, outside the button's
  // accessible name and hit area. Never edit the text used for a request.
  const runs = sentence.parts.map(part => ({
    part, text: part.kind === 'fill' ? part.instruction : part.text, before: '', after: '',
  }));
  for (const [i, run] of runs.entries()) {
    if (run.part.kind !== 'word') continue;
    const prior = runs[i - 1];
    const next = runs[i + 1];
    if (prior?.part.kind === 'plain') {
      run.before = /[([{"‘“«「（【]+$/u.exec(prior.text)?.[0] ?? '';
      prior.text = prior.text.slice(0, prior.text.length - run.before.length);
    }
    if (next?.part.kind === 'plain') {
      run.after = /^[)\]}"’”»」）】.,;:!?…。！？、，]+/u.exec(next.text)?.[0] ?? '';
      next.text = next.text.slice(run.after.length);
    }
  }
  // A longer or shorter choice can move the natural line break across a
  // control. Keep its React parent until focus leaves, including a trip
  // into its menu, or we lose pointer capture and the menu's return target.
  let boundary = leadLength;
  if (held) {
    let start = 0;
    for (const { part, text, before, after } of runs) {
      const end = start + before.length + text.length + after.length;
      if (part.kind === 'word' && part.address.index === held.index) {
        boundary = held.inLead ? Math.max(boundary, end) : Math.min(boundary, start);
        break;
      }
      start = end;
    }
  }
  let offsetInText = 0;
  for (const { part, text, before, after } of runs) {
    const to = offsetInText < boundary ? lead : rest;
    if (part.kind === 'word') {
      const index = part.address.index;
      const hold = () => { setHeld({ index, inLead: to === lead }); };
      const control = <Word key={index} word={part} active={current === part} expanded={menu === part}
        eligible={() => evaluateWord(part, sentence, library)}
        inspect={on => {
          if (on) {
            setHot(index);
            if (document.activeElement === node(index)) {
              hold();
              setRoving(index);
            }
          } else {
            setHot(old => old === index ? null : old);
            if (!open) setHeld(old => old?.index === index ? null : old);
          }
        }}
        focusWord={offset => { focusWord(part, offset); }}
        choose={id => { choose(part, id); }} open={filter => { hold(); reveal(part, filter); }} />;
      to.push(<span key={index} className={styles.cluster}>{before}{control}{after}
        {/* The words of a finished picture are all fixed: a lock says nothing there. */}
        <span className={styles.tie} aria-hidden="true"><span ref={cut} className={styles.mark} data-cut="shape" data-word-mark=""
          data-locked={part.locked && !pictured || undefined}
          onClick={event => { event.stopPropagation(); hold(); reveal(part, ''); }} /></span>
      </span>);
    } else if (part.kind === 'fill') {
      to.push(<span key={'fill-' + String(offsetInText)} className={styles.fill}>{part.instruction}</span>);
    } else if (offsetInText < boundary && offsetInText + text.length > boundary) {
      lead.push(text.slice(0, boundary - offsetInText));
      rest.push(text.slice(boundary - offsetInText));
    } else if (text) to.push(text);
    offsetInText += before.length + text.length + after.length;
  }
  const options = inspected ? evaluateWord(inspected, sentence, library) : [];
  const previous = inspected && stepChoice(options, inspected.option.id, -1);
  const next = inspected && stepChoice(options, inspected.option.id, 1);
  return <span ref={group} data-words="" className={showIndex ? styles.withIndex : undefined}>
    <span ref={cut} className={leadClass} data-lead="" data-cut="wall">{lead}</span>
    {rest.length > 0 && <span ref={cut} className={restClass} data-rest="" data-cut="">{rest}</span>}
    {showIndex && <button type="button" ref={placeAll} className={styles.all} data-all-words=""
      aria-haspopup="dialog" aria-expanded={!!cursor} aria-label={label} onClick={showWords}
      onKeyDown={event => {
        if (event.key === 'ArrowDown') showWords();
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          const word = event.key === 'ArrowLeft' ? visible.at(-1) : visible[0];
          if (word) node(word.address.index)?.focus({ preventScroll: true });
        } else return;
        event.preventDefault();
        event.stopPropagation();
      }}><span data-label={label} data-cut="" /></button>}
    {cursor && !menu && showIndex && <WordIndex anchor={all} words={words} label={label} cursor={cursor}
      filter={query => { setCursor({ ...cursor, query }); }}
      select={word => { setOpen({ index: word.address.index, filter: '' }); }}
      close={() => { setCursor(null); }} />}
    {preview && inspected && !menu && !cursor && createPortal(
      <span className={styles.preview} data-word-preview="" aria-hidden="true">
        <span>{previous?.value}</span>
        <span>{inspected.list.name}</span>
        <span>{next?.value}</span>
      </span>, preview)}
    {menu && open && <WordMenu anchor={anchor} word={menu} shown={shown} filter={open.filter}
      library={library} back={cursor ? back : undefined}
      close={() => { if (cursor) back(); else setOpen(null); }} choose={id => { choose(menu, id); }} />}
  </span>;
}
