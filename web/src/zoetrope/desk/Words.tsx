import { useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { PromptLibraryResponse } from '@atelier/shared';
import { stepChoice, evaluateWord, chooseWord } from '../../lib/wordChoice';
import type { ShownSentence } from '../../lib/commitRoll';
import type { WordPart } from '../../lib/sentence';
import type { SentenceRoll } from '../../lib/wordLocks';
import { stopFollowing } from '../strip/useStripFollow';
import { Word } from './Word';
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
  const current = words.find(word => word.address.index === roving) ?? words[0];
  const menu = words.find(word => word.address.index === open?.index);
  const inspected = words.find(word => word.address.index === hot);
  function node(index: number) {
    return group.current?.querySelector<HTMLElement>('[data-word="' + String(index) + '"]') ?? null;
  }
  function focusWord(word: WordPart, offset: number) {
    const next = words[(words.indexOf(word) + offset + words.length) % words.length];
    if (next) node(next.address.index)?.focus({ preventScroll: true });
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
  let cursor = 0;
  for (const { part, text, before, after } of runs) {
    const to = cursor < boundary ? lead : rest;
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
      to.push(before || after
        ? <span key={index} className={styles.cluster}>{before}{control}{after}</span>
        : control);
    } else if (part.kind === 'fill') {
      to.push(<span key={'fill-' + String(cursor)} className={styles.fill}>{part.instruction}</span>);
    } else if (cursor < boundary && cursor + text.length > boundary) {
      lead.push(text.slice(0, boundary - cursor));
      rest.push(text.slice(boundary - cursor));
    } else if (text) to.push(text);
    cursor += before.length + text.length + after.length;
  }
  const options = inspected ? evaluateWord(inspected, sentence, library) : [];
  const previous = inspected && stepChoice(options, inspected.option.id, -1);
  const next = inspected && stepChoice(options, inspected.option.id, 1);
  return <span ref={group} data-words="">
    <span className={leadClass}>{lead}</span>
    {rest.length > 0 && <span className={restClass}>{rest}</span>}
    {preview && inspected && !menu && createPortal(
      <span className={styles.preview} data-word-preview="" aria-hidden="true">
        <span>{previous?.value}</span>
        <span>{inspected.list.name}</span>
        <span>{next?.value}</span>
      </span>, preview)}
    {menu && open && <WordMenu anchor={anchor} word={menu} shown={shown} filter={open.filter}
      library={library} close={() => { setOpen(null); }} choose={id => { choose(menu, id); }} />}
  </span>;
}
