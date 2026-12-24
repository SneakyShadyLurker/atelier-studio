import { useRef, useState, type RefObject } from 'react';
import BatchPrompt from '../../components/Batch/BatchPrompt';
import { promptLead } from './promptLead';
import styles from './Desk.module.css';

interface Props {
  prompt: string;
  open: boolean;
  onClose: () => void;
  onTruncatedChange: (cut: boolean) => void;
  returnFocusRef: RefObject<HTMLElement | null>;
}

export function Sentence({ prompt, ...card }: Props) {
  const { lead, rest } = promptLead(prompt);
  return <div data-sentence="" className={styles.sentence} data-long={rest ? '' : undefined}
    data-wide={/[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Hangul}]/u.test(lead) || undefined}>
    <BatchPrompt prompt={lead + rest} storedPrompt={prompt} {...card}>
      <span className={styles.lead}>{lead}</span>
      {rest && <span className={styles.rest}>{rest}</span>}
    </BatchPrompt>
  </div>;
}

export function DraftSentence({ prompt }: { prompt: string }) {
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    <Sentence prompt={prompt || 'Describe a picture'} open={open} onClose={() => { setOpen(false); }}
      onTruncatedChange={setCut} returnFocusRef={trigger} />
    {cut && <div className={styles.facts}>
      <button ref={trigger} type="button" onClick={() => { setOpen(true); }}>Show full prompt</button>
    </div>}
  </>;
}
