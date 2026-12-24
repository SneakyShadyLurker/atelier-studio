import type { RefObject } from 'react';
import type { usePromptCard } from '../../hooks/useBatchActions';
import BatchPrompt from '../../components/Batch/BatchPrompt';
import { promptLead } from './promptLead';
import type { Desk } from './useDesk';
import { Words } from './Words';
import styles from './Desk.module.css';

export interface SentenceEdit {
  readonly desk: Desk;
  readonly preview: HTMLElement | null;
}

interface Props {
  prompt: string;
  edit?: SentenceEdit | undefined;
  open: boolean;
  onClose: () => void;
  onTruncatedChange: (cut: boolean) => void;
  returnFocusRef: RefObject<HTMLElement | null>;
}

export function Sentence({ prompt, edit, ...card }: Props) {
  const desk = edit?.desk;
  const parts = desk?.shown.sentence.text === prompt ? desk.shown.sentence.parts : null;
  const display = parts?.map(part => part.kind === 'fill' ? part.instruction : part.text).join('') ?? prompt;
  const { lead, rest, caption } = promptLead(display);
  const words = edit?.desk.library && !caption && parts?.some(part => part.kind === 'word' || part.kind === 'fill')
    ? <Words pictured={!!desk?.front} library={edit.desk.library} shown={edit.desk.shown} leadLength={lead.length} preview={edit.preview}
        change={edit.desk.changeRoll} leadClass={styles.lead} restClass={styles.rest} />
    : null;
  return <div data-sentence="" inert={desk?.changing} role="group" aria-label="Prompt" className={styles.sentence} data-long={rest ? '' : undefined}
    onClick={event => {
      if (!desk || event.defaultPrevented || !(event.target instanceof Element) || !event.currentTarget.contains(event.target)) return;
      if (event.target.closest('[data-word], button') || window.getSelection()?.isCollapsed === false) return;
      desk.edit();
    }}
    data-wide={/[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Hangul}]/u.test(lead) || undefined}>
    <BatchPrompt prompt={lead + rest} storedPrompt={desk?.front?.prompt ?? prompt} {...card}>
      {words ?? <><span className={styles.lead}>{lead}</span>
          {rest && <span className={styles.rest}>{rest}</span>}</>}
    </BatchPrompt>
  </div>;
}

// A step can start a draft mid-drag. A new picture can arrive mid-choice.
// The sentence stays on the desk while the picture controls are replaced.
export function DraftSentence({ prompt, edit, card }: {
  prompt: string;
  edit: SentenceEdit;
  card: ReturnType<typeof usePromptCard>;
}) {
  const { promptOpen, setPromptOpen, promptTruncated, setPromptTruncated, returnFocusRef } = card;
  return <>
    <Sentence edit={edit} prompt={prompt || 'Describe a picture'} open={promptOpen} onClose={() => { setPromptOpen(false); }}
      onTruncatedChange={setPromptTruncated} returnFocusRef={returnFocusRef} />
    {!edit.desk.front && promptTruncated && <div className={styles.draftFull} data-draft-full="">
      <button ref={returnFocusRef} type="button" onClick={() => { setPromptOpen(true); }}>Show full prompt</button>
    </div>}
  </>;
}
