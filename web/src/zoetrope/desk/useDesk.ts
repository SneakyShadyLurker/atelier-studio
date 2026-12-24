import type { Batch, PromptTemplate } from '@atelier/shared';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { apiFetch } from '../../api/client';
import type { Studio } from '../../app/useStudio';
import { sourceUploadPending, supersedeSourceHandoffs } from '../../lib/composerSourceHandoff';
import { runWhenReachable } from '../../lib/focus';
import { nextSeed } from '../../lib/seed';
import { resolveSentence } from '../../lib/sentence';
import { rollFromPins, type SentenceRoll } from '../../lib/wordLocks';
import { holdUploadsForUndo, useAtelierStore, type ComposerDraft } from '../../store/atelier';
import type { DeskEvent } from './deskSource';
import { batchSentence, forkBatch, missingInputs } from './forkBatch';

const store = useAtelierStore.getState;
const none = new Set<string>();

function useReferences(batch: Batch | undefined) {
  const refs = batch?.tiles.find(tile => tile.refImageIds?.length)?.refImageIds;
  const source = batch?.i2vSourceUploadId;
  const key = JSON.stringify([...(refs ?? []), ...(source ? [source] : [])]);
  const [checked, setChecked] = useState<{ key: string; missing: ReadonlySet<string>; error: boolean } | null>(null);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (key === '[]') return;
    const controller = new AbortController();
    const missing = new Set<string>();
    const ids = JSON.parse(key) as string[];
    void Promise.all(ids.map(async id => {
      const result = await apiFetch('/uploads/' + encodeURIComponent(id) + '/thumb', { signal: controller.signal });
      if (result.status === 404 || result.status === 410) missing.add(id);
      else if (!result.ok || !result.headers.get('Content-Type')?.startsWith('image/')) throw new Error('Unavailable');
      await result.body?.cancel();
    })).then(() => {
      if (!controller.signal.aborted) setChecked({ key, missing, error: false });
    }).catch(() => {
      if (!controller.signal.aborted) setChecked({ key, missing: none, error: true });
    });
    return () => { controller.abort(); };
  }, [key, attempt]);
  const result = checked?.key === key ? checked : null;
  return {
    missing: result?.missing ?? none,
    pending: key !== '[]' && !result,
    error: !!result?.error,
    retry: () => { setChecked(null); retry(value => value + 1); },
  };
}

function replaceDraft(draft: ComposerDraft) {
  supersedeSourceHandoffs();
  useAtelierStore.setState(state => ({ draft: { ...draft, rollQueue: state.draft.rollQueue } }));
}

function keepDraft(draft: ComposerDraft, restore: () => void) {
  if (!draft.prompt && !draft.motionPrompt && !draft.refImages.length && !draft.i2vSourceUploadId) return null;
  const release = holdUploadsForUndo([
    ...draft.refImages.flatMap(item => item.serverId ? [item.serverId] : []),
    ...(draft.i2vSourceUploadId ? [draft.i2vSourceUploadId] : []),
  ]);
  let restored = false;
  return store().addToast('Previous draft saved', 'soft', 8000, {
    label: 'Undo',
    onClick: () => {
      restored = true;
      replaceDraft(draft);
      release();
      restore();
      runWhenReachable(() => { document.querySelector<HTMLElement>('[data-edit-sentence]')?.focus(); });
    },
  }, () => {
    release();
    if (!restored) {
      for (const ref of draft.refImages) {
        if (ref.previewUrl.startsWith('blob:')) URL.revokeObjectURL(ref.previewUrl);
      }
    }
  });
}

export function useDesk(studio: Studio, front: Batch | undefined, intent: (event: DeskEvent) => void,
  { lineup = false, moving = false }: { lineup?: boolean; moving?: boolean } = {}) {
  const live = useAtelierStore(state => state.draft);
  const [seed] = useState(nextSeed);
  const { modelById, modelsQuery, promptLibrary } = studio;
  const library = promptLibrary.data;
  const refs = useReferences(front);
  const [missing, setMissing] = useState<{ source: boolean; references: boolean } | null>(null);
  const [editing, setEditing] = useState<boolean | 'initial'>(lineup ? 'initial' : false);
  // Only actions tied to the front picture have to wait for the glide.
  // Opening the draft and typing there never depend on the picture.
  const changing = !!front && moving;
  const undo = useRef<string | null>(null);
  const draftRoll = useMemo(() => live.roll ?? rollFromPins(live.prompt, null, seed, {}), [live.roll, live.prompt, seed]);
  const source = useMemo(() => front && batchSentence(front, library), [front, library]);
  const fork = useMemo(() => front && source ? forkBatch(live, front, source,
    modelsQuery.isSuccess ? modelById : undefined, refs.missing) : null,
  [live, front, source, modelById, modelsQuery.isSuccess, refs.missing]);
  const draft = fork?.draft ?? live;
  const shown = useMemo(() => source ?? {
    body: live.prompt, roll: draftRoll, sentence: resolveSentence(live.prompt, library, draftRoll, promptLibrary.gated),
  }, [source, draftRoll, live.prompt, library, promptLibrary.gated]);
  const modelId = fork || draft.modelId === draft.forkModelId ? draft.modelId : studio.effectiveModelId;
  const model = modelById.get(modelId);
  const warning = missing && missingInputs(missing.source && !!model?.supportsI2V && !draft.i2vSourceUploadId, missing.references);
  const ratio = fork ? front?.ratio ?? studio.effectiveRatio : studio.effectiveRatio;
  const duration = fork ? front?.durationFrames : studio.effectiveDuration;
  const settingError = modelsQuery.isSuccess && !model ? 'Choose an available model.'
    : model && !model.supportedRatios.includes(ratio) ? 'Choose a supported ratio.' : null;
  // A fork must be reviewed before sending. Once copied, the notice
  // describes what was left behind, not a fault in the remaining files.
  const resumeBlocked = !!(settingError ?? fork?.warning);

  useLayoutEffect(() => {
    if (!front && !live.roll && store().draft === live && live.prompt) store().setDraft({ roll: draftRoll });
  }, [front, live, draftRoll]);

  function retireUndo() {
    if (undo.current) store().dismissToast(undo.current);
    undo.current = null;
  }
  function activate(event: DeskEvent) {
    if (changing) return false;
    if (refs.pending || refs.error) {
      store().addToast(refs.error ? 'Check references again.' : 'Checking references…', 'soft');
      return false;
    }
    const before = store().draft;
    if (fork) {
      if (sourceUploadPending()) {
        store().addToast('Wait for your source still to finish uploading.', 'soft');
        return false;
      }
      if (before.refImages.some(ref => ref.status === 'uploading')) {
        store().addToast('Wait for your references to finish uploading.', 'soft');
        return false;
      }
      retireUndo();
      undo.current = keepDraft(before, () => {
        setMissing(null);
        setEditing(false);
        intent('undo');
      });
      replaceDraft(fork.draft);
      // Availability belongs to the current model. Only carry notices
      // about files omitted when the picture was copied to the draft.
      setMissing({ source: fork.missingSource, references: fork.missingReferences });
    } else {
      if (!before.roll && before.prompt === shown.body) store().setDraft({ roll: shown.roll });
      setMissing(null);
    }
    intent(event);
    return true;
  }
  function submit(enhance = false) {
    if (!activate('generate') || !model || settingError || fork?.warning) return;
    if (!model.supportsI2V && shown.sentence.parts.some(part => part.kind === 'word' || part.kind === 'fill')) {
      // Move focus before the field is removed. The same Generate
      // control stays mounted across changes of scope.
      const field = document.activeElement;
      if (editing && field instanceof HTMLTextAreaElement) {
        field.closest('[data-desk]')?.querySelector<HTMLElement>('[data-generate]')?.focus({ preventScroll: true });
      }
      setEditing(false);
    }
    studio.submitSentence(shown, enhance, { model, ratio, duration });
  }
  function resume() {
    if (!model || resumeBlocked || !activate('generate')) return false;
    studio.resumeQueue({ model, ratio, duration });
    return true;
  }
  function useTemplate(template: PromptTemplate, rollSeed: number, pins: Readonly<Record<string, string>>) {
    if (!activate('use-prompt')) return;
    store().setDraft({ prompt: template.body, roll: rollFromPins(template.body, template.id, rollSeed, pins) });
    setEditing(false);
  }
  function changeRoll(roll: SentenceRoll) {
    if (activate('roll')) store().setDraft({ roll });
  }
  function edit() {
    if (activate('edit')) setEditing(true);
  }
  function roll() {
    const { held: _release, ...pinned } = shown.roll;
    changeRoll({ ...pinned, seed: nextSeed() });
  }
  function setting(run: () => void) {
    if (activate('setting')) run();
  }
  function clearDraft(clear: () => void) {
    setMissing(null);
    clear();
  }
  return {
    draft, shown, library, model, modelId, ratio, duration, front, changing,
    editing: !!editing && !front, initialEditor: editing === 'initial', setEditing, edit, activate, setting, roll, changeRoll, useTemplate, submit, resume,
    problem: settingError ?? (fork ? fork.warning : warning), refs, clearDraft, resumeBlocked,
  };
}

export type Desk = ReturnType<typeof useDesk>;
