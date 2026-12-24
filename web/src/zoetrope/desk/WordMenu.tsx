import { useState, type RefObject } from 'react';
import { MAX_PROMPT_CHARS, type PromptLibraryResponse } from '@atelier/shared';
import { staticSegmentsLength } from '@atelier/shared/ai-fill';
import AxisDropdown from '../../components/PromptPicker/AxisDropdown';
import { buildSweepRolls } from '../../lib/buildSweepRolls';
import type { ShownSentence } from '../../lib/commitRoll';
import { collectVarOccurrences, selectableOptions } from '../../lib/promptResolver';
import { MAX_ROLL_QUEUE_ENTRIES, unsettledInFlightCount } from '../../lib/rollQueuePersist';
import type { WordPart } from '../../lib/sentence';
import { evaluateWord, stepChoice } from '../../lib/wordChoice';
import { useAtelierStore } from '../../store/atelier';
import styles from './Word.module.css';

interface Props {
  anchor: RefObject<HTMLElement | null>;
  word: WordPart;
  shown: ShownSentence;
  library: PromptLibraryResponse;
  filter: string;
  choose: (optionId: string | null) => void;
  close: () => void;
  back?: (() => void) | undefined;
}

function availableSlots() {
  const { rollQueue } = useAtelierStore.getState().draft;
  return MAX_ROLL_QUEUE_ENTRIES - rollQueue.length - unsettledInFlightCount(new Set(rollQueue.map(item => item.id)));
}

export function WordMenu({ anchor, word, shown, library, filter, choose, close, back }: Props) {
  const { body, roll, sentence } = shown;
  const { variableLists, dimensions } = library;
  const values = evaluateWord(word, sentence, library);
  const options = selectableOptions(word.occurrence, collectVarOccurrences(sentence.resolvedBody),
    sentence.picks, variableLists, dimensions);
  const [confirming, setConfirming] = useState<readonly string[] | null>(null);
  const [failure, setFailure] = useState('');
  const confirmed = confirming !== null && confirming.length === options.length
    && options.every((item, index) => confirming[index] === item.id);
  function queue() {
    if (options.length > 8 && !confirmed) {
      setConfirming(options.map(item => item.id));
      return;
    }
    const count = options.length;
    if (!count) return;
    if (count > availableSlots()) {
      setFailure('Make room in the queue for ' + String(count) + ' prompts.');
      return;
    }
    const templateId = library.templates.find(item => item.id === roll.templateId && item.body === body)?.id ?? null;
    const sweep = buildSweepRolls({ body, templateId, literal: roll.literal }, variableLists, dimensions,
      sentence.picks, word.occurrence.key, roll.seed);
    if (sweep.count !== count || sweep.rolls.some(item => {
      const length = item.resolved && item.resolved !== true ? staticSegmentsLength(item.resolved.staticSegments) : item.text.length;
      return !item.text || length > MAX_PROMPT_CHARS;
    })) {
      setFailure('Check the length and values of the prompts before queueing.');
      return;
    }
    const state = useAtelierStore.getState();
    for (const item of sweep.rolls) {
      if (!state.stashRoll({ ...item, awaitingPress: true })) return;
    }
    state.addToast('Queued ' + String(count) + (count === 1 ? ' prompt' : ' prompts'));
    close();
  }
  const adjacent = (direction: number) => stepChoice(values, word.option.id, direction);
  const step = (direction: number) => {
    const value = adjacent(direction);
    if (value) choose(value.id);
  };
  return <AxisDropdown open onClose={close} label={word.list.name} anchorRef={anchor}
    lists={variableLists} evaluations={values} currentPin={word.option.id}
    onPickRandom={() => { choose(word.locked ? null : word.option.id); close(); }}
    onPickOption={id => { choose(id); close(); }}
    word={{ locked: word.locked, initialFilter: filter, panelClass: styles.panel ?? '',
      actions: <>
        <div className={styles.tools}>
          {back && <button type="button" onClick={back}>Back to words</button>}
          <button type="button" disabled={!adjacent(-1)} onClick={() => { step(-1); }}>Previous</button>
          <button type="button" disabled={!adjacent(1)} onClick={() => { step(1); }}>Next</button>
          <button type="button" disabled={!options.length} onClick={queue}>
            {confirmed ? 'Queue ' + String(options.length) + ' prompts' : 'Queue one of each (' + String(options.length) + ')'}
          </button>
          {confirmed && <button type="button" onClick={() => { setConfirming(null); }}>Cancel</button>}
        </div>
        {failure && <div role="alert">{failure}</div>}
      </>,
    }} />;
}
