import { MAX_PROMPT_CHARS, type PromptLibraryResponse, type PromptTemplate } from '@atelier/shared';
import { PROMPT_LIBRARY_NAME_MAX_CHARS } from '@atelier/shared/prompt-limits';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { warmTextModel } from '../../api/warmTextModel';
import { resolveAiFill } from '../../api/aiFill';
import { visibleTemplate, type PromptDraftStore } from '../../components/PromptManager/draftStore';
import TextModelNote from '../../components/TextModelNote';
import { useAbortableMutation } from '../../hooks/useAbortableMutation';
import { usePatchTemplate, useTemplatePatchPending } from '../../hooks/usePromptMutations';
import { useTemplateRoll } from '../../hooks/useTemplateRoll';
import { useTextModelGate } from '../../hooks/useTextModelGate';
import { isAbortError } from '../../lib/abort';
import { freezeSentence } from '../../lib/commitRoll';
import { describeError } from '../../lib/errorCopy';
import { runWhenReachable } from '../../lib/focus';
import { buildAiFillRequest } from '../../lib/resolveAiFillItem';
import { pinAt, pinsFromEntries } from '../../lib/promptPins';
import { nextSeed } from '../../lib/seed';
import { goToTextModels } from '../../lib/textModelsNav';
import { useAtelierStore, type PromptPickerDraft } from '../../store/atelier';
import { returnFromLibrary, sameDesk, setLibraryImageSeed, type LibraryTarget } from './navigation';
import { firstRoll, previewRoll, queuedRolls, queuePreview } from './rollSnapshot';
import { RollWords } from './RollWords';
import styles from './TemplateRoll.module.css';

interface Props {
  library: PromptLibraryResponse;
  store: PromptDraftStore;
  template: PromptTemplate;
  modelId: string;
  target?: LibraryTarget | undefined;
  unavailable?: string | null;
  retryReferences?: (() => void) | undefined;
  historical?: string | undefined;
  saved: boolean;
  onSaved: (saved: boolean) => void;
}

const state = useAtelierStore.getState;

export function TemplateRoll({ library, store, template, modelId, target, unavailable, retryReferences, historical, saved, onSaved }: Props) {
  const id = template.id;
  const [initial] = useState(() => firstRoll(id));
  const edits = useSyncExternalStore(store.subscribe, () => store.getTemplate(id));
  const review = useSyncExternalStore(store.subscribe, () => !!store.getTemplateReview(id));
  const draft = useSyncExternalStore(store.subscribe, () => store.getRoll(id)) ?? initial;
  // Keep the first preview even if the user leaves before editing a word.
  useLayoutEffect(() => {
    if (!store.getRoll(id)) store.setRoll(id, initial);
  }, [store, id, initial]);
  const deleted = target?.missing?.size ?? 0;
  const referenceCount = target?.front?.tiles.find(tile => tile.refImageIds?.length)?.refImageIds?.length;
  const warning = deleted === 0 ? null : deleted === referenceCount
    ? 'All references were deleted. Use prompt copies everything else.'
    : (deleted === 1 ? '1 reference was' : String(deleted) + ' references were') + ' deleted. Use prompt copies the rest.';
  // Template pins are local to the template. The image lock belongs to
  // the visit and only transfers to the desk on Use prompt.
  const imageSeed = useAtelierStore(s => s.libraryVisit ? s.libraryVisit.imageSeed : s.draft.imageSeed);
  const motion = useAtelierStore(s => !!s.draft.motionPrompt || !!s.draft.i2vSourceUploadId);
  const locked = imageSeed === undefined ? draft.lockSeed : imageSeed?.locked === true;
  const seedValue = locked ? imageSeed?.value ?? draft.seed : draft.seed;
  const edited = !saved && !!edits;
  const body = edited ? edits.body : template.body;
  const shown = useMemo(() => previewRoll({ ...template, body }, library, draft), [template, body, library, draft]);
  const { sentence } = shown;
  const { axes, sweepAxis, sweepCount } = useTemplateRoll(library, template, draft, sentence);
  const { text, length, resolved } = freezeSentence(sentence);
  const problem = !body.trim() || !text || length > MAX_PROMPT_CHARS;
  // Older batches can lock every occurrence with one bare list name.
  // Expand it before editing so unlocking one word keeps its siblings.
  const pins = useMemo(() => {
    const aliases = new Set(axes.map(axis => axis.listName));
    const entries = Object.entries(draft.pins).filter(([key]) => !aliases.has(key));
    for (const axis of axes) {
      const inherited = pinAt(draft.pins, axis.listName);
      if (inherited !== undefined && pinAt(draft.pins, axis.key) === undefined) entries.push([axis.key, inherited]);
    }
    return pinsFromEntries(entries);
  }, [axes, draft.pins]);
  const missing = Object.keys(pins).filter(key => pinAt(sentence.picks, key) !== pins[key]);
  const pending = useTemplatePatchPending(id);
  const patchTemplate = usePatchTemplate();
  const gate = useTextModelGate();
  const simulation = useAbortableMutation();
  const [fill, setFill] = useState<{ key: string; text: string } | null>(null);
  const [waiting, setWaiting] = useState<string | null>(null);
  const [note, setNote] = useState<'Roll again' | 'Simulate' | null>(null);
  const busy = useRef<AbortSignal | null>(null);
  const rollButton = useRef<HTMLButtonElement>(null);
  const meter = useId();
  const simulateButton = useRef<HTMLButtonElement>(null);
  const useButton = useRef<HTMLButtonElement>(null);
  const sweepButton = useRef<HTMLButtonElement>(null);
  const question = useRef<HTMLDivElement>(null);
  const [confirm, setConfirm] = useState<'use' | 'sweep' | null>(null);
  const [more, setMore] = useState(false);
  // The writer is a preview only. The queue and the desk always receive
  // the sentence and its explicit blanks, never text from this request.
  const previewRef = useRef<HTMLParagraphElement>(null);
  const blanks = resolved === true ? 0 : resolved.instructions.length;
  const key = JSON.stringify([id, body, edited, modelId, draft.seed, draft.pins, text, resolved]);
  const simulated = fill?.key === key;
  const writing = waiting === key;
  const needsWriter = blanks > 0 && gate.availability === 'none';
  const actions = locked ? 'Simulate' : sweepAxis ? 'Roll again' : 'Roll again and Simulate';
  const call = locked || sweepAxis ? 'asks' : 'ask';
  const count = String(blanks) + (blanks === 1 ? ' blank' : ' blanks');
  useEffect(() => {
    if (blanks) warmTextModel(modelId, 'ai-fill');
  }, [blanks, modelId]);
  useLayoutEffect(() => () => {
    simulation.abort('template changed');
  }, [simulation, edited, body, modelId]);
  const preview = fill?.key === key ? fill.text : text;
  const queueLength = useAtelierStore(s => s.draft.rollQueue.length);
  const saving = pending || patchTemplate.isPending;
  const destination = useRef<string | null>(null);
  useLayoutEffect(() => {
    destination.current = unavailable ? null : modelId;
    return () => { destination.current = null; };
  }, [modelId, unavailable]);

  useLayoutEffect(() => {
    if (confirm) question.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [confirm]);

  function patch(change: Partial<PromptPickerDraft>) {
    simulation.abort('roll changed');
    setWaiting(null);
    setConfirm(null);
    store.setRoll(id, { ...(store.getRoll(id) ?? initial), ...change });
  }
  function cancel() {
    const trigger = confirm === 'use' ? useButton : sweepButton;
    setConfirm(null);
    runWhenReachable(() => { trigger.current?.focus({ preventScroll: true }); });
  }
  function current() {
    return store.getRoll(id) ?? initial;
  }
  function toggleSeed() {
    const active = current();
    const visit = state().libraryVisit;
    const seed = visit ? visit.imageSeed : state().draft.imageSeed;
    const lockSeed = seed === undefined ? !active.lockSeed : !seed?.locked;
    setLibraryImageSeed({ value: active.seed, locked: lockSeed });
    patch({ lockSeed });
  }
  function selected() {
    const selection = store.getSelection();
    return state().view.kind === 'prompts' && state().promptManagerTab === 'templates'
      && selection.newTemplateName === null && visibleTemplate(library.templates, selection.templateId)?.id === id
      && (!edited || store.getTemplate(id)?.body === body);
  }
  function live() {
    return selected() && current() === draft;
  }
  // The two preview actions share the writer. Only Simulate can use
  // a locked seed, and only Roll again stays available in a sweep.
  async function simulate(action: 'Roll again' | 'Simulate') {
    if (!live() || problem || writing || (action === 'Roll again' && locked)) return;
    if (busy.current && !busy.current.aborted) return;
    previewRef.current?.scrollIntoView({ block: 'nearest' });
    if (locked && simulated) {
      state().addToast('Already written for this seed', 'soft');
      return;
    }
    const rolled = locked ? draft : { ...draft, seed: nextSeed() };
    if (rolled !== draft) patch(rolled);
    const frozen = freezeSentence(previewRoll({ ...template, body }, library, rolled).sentence);
    if (!frozen.text || frozen.length > MAX_PROMPT_CHARS) return;
    if (frozen.resolved === true) return;
    if (gate.availability === 'none') {
      const origin = action === 'Roll again' ? rollButton : simulateButton;
      origin.current?.focus({ preventScroll: true });
      setNote(action);
      return;
    }
    const target = JSON.stringify([id, body, edited, modelId, rolled.seed, rolled.pins, frozen.text, frozen.resolved]);
    if (fill?.key === target) return;
    const build = buildAiFillRequest(frozen.text, library, rolled.seed, modelId, true, frozen.resolved);
    if (!build) return;
    if (build.warnings[0]) state().addToast(build.warnings[0], 'soft');
    const signal = simulation.supersede();
    busy.current = signal;
    setWaiting(target);
    await resolveAiFill(build.request, signal).then(result => {
      if (signal.aborted) return;
      if (!result.prompt.trim()) { state().addToast('The simulation returned an empty prompt.', 'soft'); return; }
      setFill({ key: target, text: result.prompt });
    }).catch((error: unknown) => {
      if (signal.aborted || isAbortError(error)) return;
      const detail = error instanceof Error && error.message.trim() ? error.message : 'Could not simulate this prompt.';
      state().addToast(detail, 'soft');
    }).finally(() => {
      if (busy.current === signal) {
        busy.current = null;
        setWaiting(null);
      }
    });
  }

  function queue() {
    if (!selected() || problem) return;
    // A second press can reach this handler before React has painted the
    // first new roll. Read the updated seed, sweep choice and locks together.
    const active = current();
    const snapshot = active === draft ? shown : previewRoll({ ...template, body }, library, active);
    const sweep = active === draft ? sweepAxis?.key ?? null : active.sweepKey;
    if (!sweep && locked) return;
    if (sweep && active === draft && sweepCount > 8 && confirm !== 'sweep') {
      setConfirm('sweep');
      return;
    }
    const items = queuedRolls(snapshot, library, sweep);
    if (sweep && items.length > 8 && (confirm !== 'sweep' || active !== draft)) {
      setConfirm('sweep');
      return;
    }
    if (sweep && active === draft && items.length !== sweepCount) {
      state().addToast('The options changed. Check the sweep before trying again.', 'soft');
      return;
    }
    if (!queuePreview(locked ? items.map(item => ({ ...item, imageSeed: seedValue })) : items)) return;
    patch(sweep ? { sweepKey: null } : { seed: nextSeed() });
    if (sweep) runWhenReachable(() => { useButton.current?.focus(); });
  }

  async function sendToDesk() {
    if (!live() || problem || saving || unavailable) return;
    const before = state().draft;
    const visit = state().libraryVisit;
    if ((before.prompt || before.motionPrompt || before.i2vSourceUploadId) && confirm !== 'use') { setConfirm('use'); return; }
    if (edited) {
      const name = edits.name.trim();
      if (review || !name || name.length > PROMPT_LIBRARY_NAME_MAX_CHARS) return;
      try {
        await patchTemplate.mutateAsync({ id, body: { name, body } });
      } catch (error) {
        state().addToast(describeError(error, 'Could not save this template.'), 'error');
        return;
      }
      const selected = store.getSelection();
      const changed = store.getTemplate(id);
      store.clearTemplateIfUnchanged(id, edits);
      if (destination.current !== modelId || state().libraryVisit !== visit || state().view.kind !== 'prompts' ||
          (changed && changed.body !== body) || selected.newTemplateName !== null ||
          visibleTemplate(library.templates, selected.templateId)?.id !== id || state().promptManagerTab !== 'templates' ||
          (store.getRoll(id) ?? initial) !== draft || !sameDesk(state().draft, before)) {
        state().addToast('Saved. Your current prompt was kept.', 'soft');
        setConfirm(null);
        return;
      }
    }
    returnFromLibrary({ ...shown, roll: { ...shown.roll, templateId: id } }, { locked, value: seedValue }, target);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(preview);
      state().addToast('Prompt copied');
    } catch {
      state().addToast('Could not copy prompt', 'soft');
    }
  }
  return <section className={styles.roll} aria-label="Rolled sentence" data-template-roll={id}>
    <div className={styles.reading}>
      {edits && <div className={styles.tabs}>
        <button type="button" aria-pressed={edited} onClick={() => { onSaved(false); }}>Edited</button>
        <button type="button" aria-pressed={saved} onClick={() => { onSaved(true); }}>Saved</button>
      </div>}
      <p ref={previewRef} className={styles.sentence} role="status" aria-atomic="true" tabIndex={-1} data-roll-preview=""
        aria-label={simulated ? 'Simulated prompt preview' : blanks ? 'Prompt preview' : 'Resolved prompt preview'}
        onKeyDown={event => {
          if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'a') return;
          event.preventDefault();
          const selection = window.getSelection();
          if (!selection) return;
          const range = document.createRange();
          range.selectNodeContents(event.currentTarget);
          selection.removeAllRanges();
          selection.addRange(range);
        }}>
        {fill?.key === key ? fill.text : sentence.parts.map((part, index) => {
          const k = String(index);
          if (part.kind === 'word') return <strong key={k}>{part.option.value}</strong>;
          if (part.kind === 'fill') return <em key={k}>{part.instruction}</em>;
          return part.text;
        })}
      </p>
      <div id={meter} className={styles.meter} aria-live="polite">
        <span>
          {simulated ? <>Simulated, seed {draft.seed}. {preview.length} of {MAX_PROMPT_CHARS} characters. The desk and queue keep the AI instructions.</>
            : <>{length} of {MAX_PROMPT_CHARS} characters{blanks > 0 && ', before AI fills'}
              {writing ? '. Writing ' + count
                : needsWriter ? '. AI fills need a text model.' : blanks > 0 ? '. AI fills expand at Generate.' : ''}</>}
          {!writing && !needsWriter && blanks > 0 && !(locked && (simulated || sweepAxis)) &&
            <span> {actions} {call} the writer to fill {count}.</span>}
          {locked && <span> Seed locked.</span>}
        </span>
        {(!blanks || simulated) && <button type="button" disabled={problem} onClick={() => { void copy(); }}>Copy</button>}
      </div>
      {historical && historical !== text && <details>
        <summary>The stored prompt differs from this roll</summary>
        <p>{historical}</p>
      </details>}
      {missing.length > 0 && <p role="status">No longer available: {missing.join(', ')}</p>}
      {sentence.warnings.map((message, index) => <p role="status" key={String(index)}>{message}</p>)}
      {problem && <p role="alert">{length > MAX_PROMPT_CHARS ? 'Shorten this prompt before using it.' : 'Finish the text to roll.'}</p>}
      {unavailable && <p role="status">{unavailable}</p>}
      {warning && confirm !== 'use' && <p role="status">{warning}</p>}
      {retryReferences && <button type="button" onClick={retryReferences}>Check again</button>}
      {!unavailable && target?.front && target.model.availability?.ok === false &&
        <p role="status">{target.model.name} is offline. You can prepare this edit now and generate when it's back.</p>}
      <RollWords axes={axes} sentence={sentence} library={library} draft={{ ...draft, pins }} patch={patch} />
    </div>
    {confirm ? <div ref={question} className={styles.question} role="group" aria-label="Confirm choice"
      onKeyDown={event => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing && !saving) { event.preventDefault(); event.stopPropagation(); cancel(); }
      }}>
      {confirm === 'use' ? <>
        {warning && <p role="status">{warning}</p>}
        <p>{motion
          ? edited ? 'Save this template and replace your video draft with an image prompt?' : 'Replace your video draft with an image prompt?'
          : edited ? 'Save this template and replace the prompt on the desk?' : 'Replace the prompt on the desk?'}</p>
        <button type="button" disabled={saving} onClick={cancel}>Keep desk prompt</button>
        <button type="button" disabled={saving || !!unavailable} onClick={() => { void sendToDesk(); }}>{edited ? 'Save and replace' : 'Replace'}</button>
      </> : <>
        <p>Queue {sweepCount} prompts?</p>
        <button type="button" onClick={cancel}>Cancel</button>
        <button type="button" onClick={queue}>Queue {sweepCount}</button>
      </>}
    </div> : <div className={styles.actions} data-more={more}>
      <button type="button" ref={rollButton} aria-describedby={meter} disabled={locked || problem || writing}
        onClick={() => { void simulate('Roll again'); }}>Roll again</button>
      {!sweepAxis && <button type="button" ref={simulateButton} aria-describedby={meter} disabled={problem || writing}
        data-tip={needsWriter ? 'Preview the final prompt here. AI fills need a text model.' : 'Preview the final prompt here'}
        onClick={() => { void simulate('Simulate'); }}>Simulate</button>}
      <button type="button" className={styles.more} aria-expanded={more} onClick={() => { setMore(!more); }}>More</button>
      <div>
        <button type="button" aria-pressed={locked} onClick={toggleSeed}>Lock seed</button>
        <span>{seedValue}</span>
        <button type="button" ref={sweepButton} disabled={problem || (sweepAxis ? !sweepCount : locked)}
          onClick={queue}>{sweepAxis ? 'Queue ' + String(sweepCount) + ' prompts' : 'Stash and roll'}</button>
        {queueLength > 0 && <span>{queueLength} queued</span>}
      </div>
      <button ref={useButton} type="button" className={styles.use}
        disabled={saving || problem || !!unavailable || (edited && (review || !edits.name.trim() || edits.name.trim().length > PROMPT_LIBRARY_NAME_MAX_CHARS))}
        onClick={() => { void sendToDesk(); }}>{edited ? 'Save and use' : 'Use prompt'}</button>
    </div>}
    <TextModelNote open={note !== null} anchorRef={note === 'Roll again' ? rollButton : simulateButton} action={note ?? 'Simulate'} escape="top-level"
      onClose={() => { setNote(null); }} navigateToTextModels={goToTextModels} />
  </section>;
}
