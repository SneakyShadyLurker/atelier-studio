import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { PromptLibraryResponse } from '@atelier/shared';
import { resolveSentence } from '../../src/lib/sentence';
import { rollFromPins } from '../../src/lib/wordLocks';
import { useAtelierStore } from '../../src/store/atelier';
import '../../src/styles/global.css';
import styles from '../../src/zoetrope/desk/Desk.module.css';
import { Words } from '../../src/zoetrope/desk/Words';
import { promptLead } from '../../src/zoetrope/desk/promptLead';
import { promptLibrary } from '../studio/fixture';

const source = promptLibrary.variableLists[0];
if (!source) throw new Error('Empty lighting fixture');
const punctuation = new URLSearchParams(location.search).get('punctuation');
const values = source.options.map(item => item.value);
const library: PromptLibraryResponse = {
  ...promptLibrary,
  variableLists: [{
    ...source, options: Array.from({ length: 11 }, (_, i) => ({
      id: 'value-' + String(i), listId: source.id, weight: 1, sortOrder: i, tagIds: [i === 1 ? 'luminous' : 'quiet'],
      value: punctuation && i === 0 ? (punctuation === 'long' ? 'golden'.repeat(10) : 'warm dusk light')
        : String(values[i % values.length]) + ' ' + String(i),
    })),
  }, {
    ...source, id: 'mood', name: 'mood',
    options: [{ id: 'quiet', listId: 'mood', sortOrder: 0, tagIds: ['quiet'], weight: 1, value: 'quiet' }],
  }],
};
const boundary = new URLSearchParams(location.search).has('boundary');
const body = boundary ? 'A portrait beside the canal, photographed in late spring with {{var::lighting}}, by the {{var::mood}} water'
  : punctuation ? 'A lighthouse in ({{var::lighting}}), {{ai-fill: describe the sky}}'
  : '{{var::lighting}} and {{var::mood}}';
function Sample() {
  const [roll, change] = useState(() => rollFromPins(body, null, 23, { lighting: 'value-0', mood: 'quiet' }));
  const [preview, host] = useState<HTMLDivElement | null>(null);
  const items = useAtelierStore(store => store.draft.rollQueue);
  const sentence = resolveSentence(body, library, roll);
  return <>
    <div data-picture="" />
    <section>
      <div className={styles.sentence}>
        <Words library={library} shown={{ body, roll, sentence }} preview={preview} change={change}
          leadLength={boundary ? promptLead(sentence.text).lead.length : sentence.text.length}
          leadClass={styles.lead} restClass={styles.rest} />
      </div>
      <div ref={host} />
      <output>{items.length}</output>
    </section>
  </>;
}

const main = document.querySelector('main');
if (main) createRoot(main).render(<Sample />);
