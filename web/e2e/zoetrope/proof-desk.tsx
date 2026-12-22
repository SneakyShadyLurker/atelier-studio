import { useLayoutEffect, useRef, useState } from 'react';
import { batches, promptLibrary } from '../studio/fixture';
import { promptLead } from '../../src/zoetrope/desk/promptLead';
import './proof-desk.css';

const prose = batches.map(batch => batch.prompt).join('. ') + '. ';
const words = Array.from({ length: 30 }, (_, i) =>
  promptLibrary.variableLists[0]?.options[i % 3]?.value ?? 'light');
const samples = [
  ...[60, 600, 2000, 6000].map(n => prose.repeat(25).slice(0, n)),
  JSON.stringify({ high_level_description: batches[2]?.prompt, compositional_deconstruction: {
    background: 'Sky', elements: [{ type: 'obj', desc: 'Moon' }],
  } }),
  '夕暮れの静かな海辺の天文台。海霧の向こうに暖かな窓の光が浮かぶ。'.repeat(12),
  words.join(', '),
  prose.slice(0, 120),
  prose.slice(0, 190),
  JSON.stringify({ high_level_description: prose.repeat(2).split(' ').slice(0, 50).join(' '),
    compositional_deconstruction: { background: 'Sky', elements: [] } }),
];

function Marked({ text, rolled }: { text: string; rolled: boolean }) {
  if (!rolled) return text;
  return text.split(/(,\s*)/).map((part, i) => i % 2 ? part : <u key={i}>{part}</u>);
}

export function ProofDesk() {
  const [index, setIndex] = useState(0);
  const [white, setWhite] = useState(false);
  const [clipped, setClipped] = useState(false);
  const sentence = useRef<HTMLParagraphElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const wordList = useRef<HTMLDialogElement>(null);
  const prompt = samples[index] ?? '';
  const rolled = index === 6;
  const { lead, rest, caption } = promptLead(prompt);
  useLayoutEffect(() => {
    const node = sentence.current;
    if (!node) return;
    const measure = () => {
      // Imbue's ink can extend below its last line box. Compare the
      // unclamped line boxes instead of treating ink overflow as lost text.
      const copy = node.cloneNode(true) as HTMLElement;
      copy.style.cssText = `position:absolute;visibility:hidden;width:${node.getBoundingClientRect().width}px;height:auto`;
      for (const span of copy.querySelectorAll('span')) span.style.webkitLineClamp = 'unset';
      node.after(copy);
      const lines = (span: Element) => Math.round(span.getBoundingClientRect().height / parseFloat(getComputedStyle(span).lineHeight));
      const lost = [...copy.children].some((child, i) => {
        const original = node.children[i];
        return original && (lines(child) > lines(original)
          || original.getBoundingClientRect().bottom > node.getBoundingClientRect().bottom);
      });
      copy.remove();
      setClipped(lost);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    for (const span of node.children) observer.observe(span);
    document.fonts.addEventListener('loadingdone', measure);
    return () => {
      document.fonts.removeEventListener('loadingdone', measure);
      observer.disconnect();
    };
  }, [index]);
  return <section id="proof-desk" data-white={white} data-sample={index}>
    <header>
      <span>Atelier</span>
      <button onClick={() => { setIndex((index + 1) % samples.length); }}>Next prompt</button>
      <button onClick={() => { setWhite(!white); }}>{white ? 'Black room' : 'White room'}</button>
    </header>
    <div className="proof-batch">Copy prompt &nbsp; Re-roll &nbsp; Pin &nbsp; Move &nbsp; Archive &nbsp; More</div>
    <p ref={sentence} lang={index === 5 ? 'ja' : 'en'} data-long={!!rest}>
      <span><Marked text={lead} rolled={rolled} /></span>
      {rest && <span><Marked text={rest} rolled={rolled} /></span>}
    </p>
    <div className="proof-more">
      {(caption || clipped) && <button onClick={() => { dialog.current?.showModal(); }}>Show full prompt</button>}
      {rolled && <button onClick={() => { wordList.current?.showModal(); }}>30 words</button>}
    </div>
    <div className="proof-settings"><u>Four</u> <u>square</u> pictures by <u>Test Alpha</u> in <u>Unsorted</u></div>
    <div className="proof-tools">Attach &nbsp; Templates &nbsp; Roll the words &nbsp; Queue</div>
    <div className="proof-go"><span>Generate</span> Enhance</div>
    <dialog ref={dialog}>
      <button onClick={() => { dialog.current?.close(); }}>Close</button>
      <pre>{prompt}</pre>
    </dialog>
    <dialog ref={wordList}>
      <button onClick={() => { wordList.current?.close(); }}>Close</button>
      <ol>{words.map((word, i) => <li key={i}><span>Lighting {i + 1}</span> <u>{word}</u></li>)}</ol>
    </dialog>
  </section>;
}
