import type { PromptLibraryResponse } from '@atelier/shared';
import { useRef, useState } from 'react';
import AxisDropdown from '../../components/PromptPicker/AxisDropdown';
import { buildAxisListItems } from '../../components/PromptPicker/subjectDividers';
import { pinAt, withoutPin } from '../../lib/promptPins';
import { evaluateAxis, occurrenceLabel, type VarOccurrence } from '../../lib/promptResolver';
import type { Sentence } from '../../lib/sentence';
import type { PromptPickerDraft } from '../../store/atelier';
import styles from './TemplateRoll.module.css';

interface Props {
  axes: readonly VarOccurrence[];
  library: PromptLibraryResponse;
  sentence: Sentence;
  draft: PromptPickerDraft;
  patch: (update: Partial<PromptPickerDraft>) => void;
}

function Choice({ axis, axes, sentence, draft, library, patch }: Props & { axis: VarOccurrence }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const key = axis.key;
  const label = occurrenceLabel(axes, axis);
  const list = library.variableLists.find(item => item.name === axis.listName);
  const id = pinAt(sentence.picks, key);
  const picked = list?.options.find(item => item.id === id);
  const locked = pinAt(draft.pins, key) !== undefined;
  const sweep = key === draft.sweepKey;
  function choose(value?: string) {
    const pins = value === undefined ? withoutPin(draft.pins, key) : { ...draft.pins, [key]: value };
    patch({ pins });
    setOpen(false);
  }
  return <li className={styles.slot}>
    <span>{label}</span>
    <button ref={anchor} type="button" className={styles.value} aria-label={label + ', ' + (picked?.value ?? 'Choose')}
      data-axis-trigger="" aria-expanded={open} aria-haspopup="dialog" onClick={() => { setOpen(!open); }}>{picked?.value ?? 'Choose'}</button>
    <div>
      <button type="button" aria-pressed={locked} aria-label={'Lock ' + label} disabled={!picked && !locked}
        onClick={() => { choose(locked ? undefined : id); }}>{locked ? 'Unlock' : 'Lock'}</button>
      <button type="button" aria-pressed={sweep} aria-label={'Sweep ' + label}
        onClick={() => { patch({ sweepKey: sweep ? null : key }); }}>Sweep</button>
    </div>
    {open && <AxisDropdown open onClose={() => { setOpen(false); }} label={label} anchorRef={anchor}
      lists={library.variableLists} currentPin={id}
      evaluations={evaluateAxis(axis, axes, sentence.pins, library.variableLists, library.dimensions)}
      onPickRandom={() => { choose(locked ? undefined : id); }}
      onPickOption={choose}
      word={{ locked, initialFilter: '', actions: null, panelClass: styles.menu ?? '', inline: true }} />}
  </li>;
}

export function RollWords(props: Props) {
  const { axes, draft } = props;
  const groups = buildAxisListItems(axes).filter(item => item.kind === 'divider');
  return <div className={styles.words} data-columns={axes.length <= 4 ? axes.length : undefined}>
    {groups.map(group => {
      const entries = axes.filter(axis => axis.subject === group.subject);
      const locks = entries.filter(axis => pinAt(draft.pins, axis.key) !== undefined).length;
      return <details key={group.label} open>
        <summary>{group.label} <span>{entries.length} {entries.length === 1 ? 'word' : 'words'}, {locks} locked</span></summary>
        <ul>{entries.map(axis => <Choice key={axis.key} axis={axis} {...props} />)}</ul>
      </details>;
    })}
  </div>;
}
