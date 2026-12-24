import type { PromptLibraryResponse, PromptTemplate } from '@atelier/shared';
import { useLayoutEffect, useState, useSyncExternalStore, type ReactNode, type SyntheticEvent } from 'react';
import type { Studio } from '../../app/useStudio';
import BrainstormPhase from '../../components/PromptPicker/BrainstormPhase';
import type { PromptDraftStore } from '../../components/PromptManager/draftStore';
import { runWhenReachable } from '../../lib/focus';
import { goToTextModels } from '../../lib/textModelsNav';
import { useAtelierStore, type LibraryVisit } from '../../store/atelier';
import { returnFromLibrary } from './navigation';
import { useReferences } from '../desk/useDesk';
import { TemplateRoll } from './TemplateRoll';
import styles from './TemplateRoll.module.css';

type Page = 'list' | 'roll' | 'edit' | 'brainstorm';
type Target = NonNullable<LibraryVisit['target']>;
const state = useAtelierStore.getState;

function accept(store: PromptDraftStore, target: Target) {
  if (!target.templateId) return;
  store.setRoll(target.templateId, {
    templateId: target.templateId, seed: target.rollSeed, pins: { ...target.pins },
    lockSeed: false, sweepKey: null,
  });
  store.setSelection({ ...store.getSelection(), templateId: target.templateId, newTemplateName: null });
}

export function useTemplateArrival(
  studio: Studio | undefined, store: PromptDraftStore,
  library: PromptLibraryResponse | undefined, selected: PromptTemplate | null,
) {
  const visit = useAtelierStore(s => studio && s.libraryVisit);
  const [page, setPage] = useState<Page>('list');
  const [saved, setSaved] = useState(false);
  const [collision, setCollision] = useState<Target | null>(null);
  const [missing, setMissing] = useState<Target | null>(null);
  const [history, setHistory] = useState<Target | null>(null);
  const [handled, setHandled] = useState<Target | null>(null);
  const target = visit?.target;
  if (target && library && target !== handled) {
    setHandled(target);
    setSaved(false);
    setMissing(null);
    setHistory(null);
    setCollision(null);
    if (!target.templateId || !library.templates.some(t => t.id === target.templateId)) setMissing(target);
    else if (store.getTemplate(target.templateId) || store.getTemplateReview(target.templateId)) setCollision(target);
    else setHistory(target);
    setPage('roll');
  }

  useLayoutEffect(() => {
    if (!handled || state().libraryVisit?.target !== handled || state().view.kind !== 'prompts') return;
    if (history === handled) accept(store, handled);
    const visit = state().libraryVisit;
    if (visit) {
      const { target: _consumed, ...origin } = visit;
      useAtelierStore.setState({ libraryVisit: origin });
    }
    runWhenReachable(() => {
      document.querySelector<HTMLElement>('[data-library-choice] button, [data-roll-preview]')?.focus();
    });
  }, [store, handled, history]);

  function choose(next: Page) {
    setPage(next);
    setMissing(null);
    setCollision(null);
    setSaved(false);
    setHistory(null);
    const selector = next === 'list' ? '[data-template-page] button[aria-pressed="true"]'
      : next === 'roll' ? '[data-roll-preview]' : next === 'edit' ? '[data-template-editor] textarea' : '[data-brainstorm] textarea';
    runWhenReachable(() => { document.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true }); });
  }

  function apply(useSaved: boolean) {
    if (!collision) return;
    accept(store, collision);
    setCollision(null);
    setHistory(collision);
    setSaved(useSaved);
    runWhenReachable(() => { document.querySelector<HTMLElement>('[data-roll-preview]')?.focus(); });
  }

  return { page, rememberPane: setPage, choose, collision, apply, missing, saved, setSaved,
    historical: selected && history?.templateId === selected.id ? history.prompt : undefined };
}

interface Props {
  studio: Studio;
  store: PromptDraftStore;
  library: PromptLibraryResponse;
  template: PromptTemplate | null;
  arrival: ReturnType<typeof useTemplateArrival>;
  children: ReactNode;
  onCreate: () => void;
}

export function TemplateWorkspace({ studio, store, library, template, arrival, children, onCreate }: Props) {
  const { page, collision, missing, choose, apply } = arrival;
  const hasDraft = useSyncExternalStore(store.subscribe, () =>
    !!template && !!(store.getTemplate(template.id) ?? store.getTemplateReview(template.id)));
  // Both panels are visible on wide screens. Keep the one in use when space runs out.
  function rememberPane(event: SyntheticEvent<HTMLElement>) {
    const target = event.target;
    if (!(target instanceof Element) || !event.currentTarget.contains(target)) return;
    if (target.closest('[data-template-editor]')) arrival.rememberPane('edit');
    if (target.closest('[data-template-roll]')) arrival.rememberPane('roll');
  }
  const { effectiveModelId, models } = studio;
  const origin = useAtelierStore(s => s.libraryVisit?.front);
  const lastImage = useAtelierStore(s => s.draft.lastImageModelId);
  const [ideaModel, setIdeaModel] = useState<string>();
  const imageModels = models.filter(m => !m.outputsVideo && !m.supportsI2V);
  const images = imageModels.filter(m => !m.requiresKey && m.availability?.ok !== false);
  const pictured = imageModels.find(m => m.id === origin?.modelId);
  const deskModel = images.find(m => m.id === effectiveModelId)
    ?? images.find(m => m.id === lastImage) ?? images[0];
  const model = pictured ?? deskModel;
  const ideas = images.find(m => m.id === ideaModel) ?? deskModel;
  const selected = studio.modelById.get(studio.draftSettings.modelId) ?? studio.effectiveModel;
  const replaceVideo = !!selected?.outputsVideo || !!selected?.supportsI2V || !!studio.effectiveModel?.outputsVideo;
  const front = pictured ? origin : undefined;
  const refs = useReferences(front);
  const unavailable = !model ? 'No image model available' : refs.pending ? 'Checking references…'
    : refs.error ? 'Could not check references.' : refs.missing.size ? 'Some references are no longer available.' : null;
  const choices = imageModels.map(model => ({
    label: model.name, value: model.id, group: model.backend === 'local' ? 'Local' : 'Cloud',
    mossLayout: (model.mossLayout === true || model.ideogramLayout === true) && !model.requiresReferenceImages,
    ...(model.requiresKey ? { hint: 'Needs your API key' } : model.availability?.ok === false ? { hint: 'Offline' } : {}),
  }));
  function back() {
    if (!returnFromLibrary()) choose('list');
  }
  if (collision || missing) {
    return <section className={styles.collision} data-library-choice="" onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.stopPropagation(); event.preventDefault(); back(); }
    }}>
      {collision && <>
        <p>You have unsaved edits to {library.templates.find(t => t.id === collision.templateId)?.name}. Where should this roll open?</p>
        <button type="button" onClick={() => { apply(true); }}>Open saved version</button>
        <button type="button" onClick={() => { apply(false); }}>Use my edits</button>
        <button type="button" onClick={back}>Cancel</button>
      </>}
      {missing && <>
        <p>This template is no longer available.</p>
        <p>{missing.prompt}</p>
        <button type="button" onClick={back}>Back</button>
        <button type="button" onClick={() => { state().openSaveTemplate(missing.prompt); }}>Save as new template</button>
        <button type="button" onClick={() => {
          void navigator.clipboard.writeText(missing.prompt).then(() => state().addToast('Prompt copied'))
            .catch(() => state().addToast('Could not copy prompt', 'soft'));
        }}>Copy prompt</button>
      </>}
    </section>;
  }
  return <section className={styles.workspace} data-page={page} data-no-roll={!template || undefined}
    aria-label="Template workspace" onFocusCapture={rememberPane} onPointerDownCapture={rememberPane}>
    <div className={styles.switcher}>
      <button type="button" onClick={() => { choose('list'); }}>Back to templates</button>
      {children && <button type="button" aria-pressed={page === 'edit'}
        aria-label="Edit" aria-description={hasDraft ? 'Unsaved changes' : undefined}
        onClick={() => { choose('edit'); }}>Edit{hasDraft && ' •'}</button>}
      {template && <button type="button" aria-pressed={page === 'roll' || page === 'list'}
        onClick={() => { choose('roll'); }}>Rolled</button>}
    </div>
    {page === 'brainstorm' ? <div className={styles.brainstorm} data-brainstorm="">
      <BrainstormPhase library={library} modelOptions={choices} modelId={ideas?.id ?? ''}
        onModelChange={id => {
          const model = studio.modelById.get(id);
          if (model?.requiresKey) { state().openByok(); return; }
          if (model?.availability?.ok === false) { state().addToast('This model is offline.', 'soft'); return; }
          setIdeaModel(id);
        }}
        navigateToTextModels={goToTextModels} onBack={() => { choose('list'); }} />
    </div> : <>
      {template && <TemplateRoll key={template.id} template={template} library={library} store={store}
        saved={arrival.saved} onSaved={arrival.setSaved} modelId={model?.id ?? effectiveModelId}
        target={model ? { model, replaceVideo, ...(front ? { front } : {}) } : undefined} unavailable={unavailable}
        retryReferences={refs.error ? refs.retry : undefined}
        historical={arrival.historical} />}
      {children && <div className={styles.edit} data-template-editor="">{children}</div>}
      {!children && !template && <div>
        <p>No templates yet</p><button type="button" onClick={onCreate}>New template</button>
        <button type="button" onClick={() => { choose('brainstorm'); }}>Brainstorm</button>
      </div>}
    </>}
  </section>;
}
