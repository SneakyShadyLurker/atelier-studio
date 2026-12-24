import { useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import type { Studio } from '../../app/useStudio';
import { useComposerController } from '../../hooks/useComposerController';
import { usePromptCard } from '../../hooks/useBatchActions';
import { batchPromptLabel } from '../../lib/queueLabel';
import { runWhenReachable } from '../../lib/focus';
import { isImeComposing } from '../../lib/ime';
import { modelSelectionPatch, promptPickerAvailable } from '../../lib/modelSelection';
import { useAtelierStore } from '../../store/atelier';
import type { Picture } from '../strip/useStripItems';
import { BatchRow } from './BatchRow';
import type { DeskEvent, DeskSource } from './deskSource';
import { GenerateButton } from './GenerateButton';
import { Readouts } from './Readouts';
import { DraftSentence } from './Sentence';
import { SentenceEditor } from './SentenceEditor';
import { SettingsLine } from './SettingsLine';
import { Tools } from './Tools';
import { useDesk } from './useDesk';
import { useDeskViewport } from './useDeskViewport';
import { release } from '../scene/motion';
import styles from './Compose.module.css';

interface Props {
  studio: Studio;
  picture: Picture | undefined;
  first: boolean;
  moving: boolean;
  source: DeskSource;
  intent: (event: DeskEvent) => void;
  returnFocus: () => void;
  visitDraft?: () => void;
  uploadStill?: Ref<(files: readonly File[]) => Promise<void>>;
  lineup?: { collapsed: boolean; toggle: () => void };
  children: ReactNode;
}

export function Desk({ studio, picture, first, moving, source, intent, returnFocus, lineup, visitDraft, uploadStill, children }: Props) {
  const draft = source === 'draft' || !picture;
  const front = draft ? undefined : picture.batch;
  const desk = useDesk(studio, front, intent, { lineup: !!lineup, moving });
  const { model, draft: displayed, shown, modelId, ratio, duration, refs, setEditing } = desk;
  const [preview, host] = useState<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const expanded = useAtelierStore(state => state.composerExpanded);
  const arriveWithRoll = useAtelierStore(state => state.arriveWithRoll);
  const root = useRef<HTMLDivElement>(null);
  useDeskViewport(root, desk.editing && !lineup?.collapsed, lineup ? 'lineup' : 'strip', lineup?.toggle);
  const placed = useRef(new WeakSet<HTMLTextAreaElement>());
  const edit = { desk, preview };
  const card = usePromptCard();
  const controls = useComposerController({
    models: studio.models, modelById: studio.modelById,
    modelId, ratio, count: displayed.count, durationFrames: duration,
    prompt: displayed.prompt,
    disabled: !model || studio.models.length === 0 || refs.error || refs.pending,
    retryingPrepared: studio.retryingPrepared,
    onSubmit: () => {
      desk.submit();
      release(root.current);
    },
    onSubmitEnhanced: () => {
      desk.submit(true);
      release(root.current);
    },
    onModelChange: id => {
      if (id === modelId && id === displayed.modelId) return;
      desk.setting(() => {
        if (front) useAtelierStore.getState().setDraft(modelSelectionPatch(id, studio.modelById.get(id)));
        else studio.onModelChange(id);
      });
    },
    onPromptChange: studio.onPromptChange,
    onCountChange: studio.onCountChange,
    onDurationChange: studio.onDurationChange,
    onRatioChange: studio.onRatioChange,
  }, {
    frontId: front?.id,
    draft: displayed,
    blanks: shown.sentence.parts.filter(part => part.kind === 'fill').length,
    unlocked: shown.sentence.parts.filter(part => part.kind === 'word' && !part.locked).length,
  });

  useImperativeHandle(uploadStill, () => controls.uploadSourceStill, [controls.uploadSourceStill]);

  // Edit, Animate, Extend and the skip link share the existing handoff.
  // The desk never opens the old floating composer or its modal scrim.
  useLayoutEffect(() => {
    // While the viewer is leaving it still owns the strip position and
    // the focus trap. Consume the handoff only once the desk is reachable.
    if (studio.mainInert) return;
    if (arriveWithRoll && useAtelierStore.getState().arriveWithRoll) {
      useAtelierStore.setState({ arriveWithRoll: false });
      setEditing(false);
      intent('use-prompt');
      runWhenReachable(() => {
        root.current?.querySelector<HTMLElement>('[role="spinbutton"], [data-edit-sentence]')?.focus({ preventScroll: true });
      });
      return;
    }
    if (expanded) {
      visitDraft?.();
      intent('edit');
      setEditing(true);
      // Reopening the Draft frame can leave the same editor mounted.
      root.current?.querySelector<HTMLTextAreaElement>('[data-sentence] textarea')?.focus({ preventScroll: true });
    }
    if (expanded) useAtelierStore.getState().setComposerExpanded(false);
  }, [expanded, studio.mainInert, arriveWithRoll, intent, setEditing, visitDraft]);
  useLayoutEffect(() => {
    if (source === 'front' && !expanded) setEditing(false);
  }, [source, expanded, setEditing]);

  const attach = (files: readonly File[]) => {
    if (!files.length || !desk.activate('attach')) return;
    if (controls.isI2VMode) void controls.uploadSourceStill(files);
    else controls.enqueueFiles(files);
  };
  const sentence = controls.isI2VMode ? displayed.motionPrompt ?? '' : shown.sentence.text;
  return <div ref={root} id="atelier-composer" data-desk="" data-lit="" data-hall={lineup ? undefined : ''} data-collapsed={lineup?.collapsed ? true : undefined} data-desk-batch={picture?.batch.id}
    data-source={draft ? 'draft' : 'front'} className={styles.desk}
    data-drag={dragging || undefined}
    data-testid="composer-drop-surface"
    onDragOver={event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      setDragging(true);
    }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
    onDrop={event => {
      event.preventDefault();
      setDragging(false);
      attach(Array.from(event.dataTransfer.files));
    }}
    onPaste={event => { attach(Array.from(event.clipboardData.files)); }}
    onFocus={event => {
      if (event.target instanceof HTMLTextAreaElement) placed.current.add(event.target);
      controls.setComposerFocused(true);
    }}
    onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) controls.setComposerFocused(false);
    }}
    onKeyDown={event => {
      if (desk.changing || event.defaultPrevented || isImeComposing(event) || event.repeat || !event.currentTarget.contains(event.target as Node)) return;
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        if (event.shiftKey) controls.enhanceFrom(controls.enhanceButtonRef);
        else controls.submit();
      }
    }}>
    {lineup && <button type="button" data-fold="" className={styles.fold}
      onClick={() => {
        if (lineup.collapsed) setEditing(true);
        lineup.toggle();
      }}
      onKeyDown={event => {
        if (!lineup.collapsed || isImeComposing(event) || event.ctrlKey || event.altKey || event.metaKey ||
          event.key === ' ' || Array.from(event.key).length !== 1) return;
        event.preventDefault();
        const field = root.current?.querySelector('textarea');
        const text = controls.isI2VMode ? displayed.motionPrompt ?? '' : displayed.prompt;
        const range = field && placed.current.has(field) ? field : null;
        const start = range?.selectionStart ?? text.length;
        const end = range?.selectionEnd ?? text.length;
        const next = text.slice(0, start) + event.key + text.slice(end);
        const caret = start + event.key.length;
        controls.setDraft(controls.isI2VMode ? { motionPrompt: next } : { prompt: next });
        controls.warmComposer(next);
        setEditing(true);
        lineup.toggle();
        runWhenReachable(() => {
          const node = root.current?.querySelector('textarea');
          node?.focus({ preventScroll: true });
          node?.setSelectionRange(caret, caret);
        });
      }}
      aria-expanded={!lineup.collapsed} aria-label={lineup.collapsed ? 'Expand composer' : 'Minimize composer'}>
      {lineup.collapsed ? <>
        <span>{sentence || 'Describe a picture'}</span>
        <span>Edit</span>
      </> : 'Minimize'}
    </button>}
    {lineup?.collapsed && controls.rollQueue.length > 0 && <button type="button" className={styles.foldQueue}
      aria-haspopup="dialog" onClick={event => {
        event.currentTarget.focus({ preventScroll: true });
        controls.setQueueExpanded(true);
      }}>Queue ({controls.rollQueue.length})</button>}
    <div className={styles.arrival} inert={desk.changing || undefined}>{children}</div>
    {picture && <BatchRow key={picture.batch.id} studio={studio} picture={picture}
      fromFront={!!front} canOpenPicker={promptPickerAvailable(studio.promptsEnabled, model)}
      first={first} moving={moving} editing={desk.editing} card={front ? card : undefined} returnFocus={returnFocus} />}
    {desk.editing ? <SentenceEditor leave={() => {
          if (lineup) lineup.toggle();
          else setEditing(false);
          runWhenReachable(() => {
            root.current?.querySelector<HTMLElement>('[data-fold], [data-edit-sentence], [aria-label="Expand composer"]')?.focus({ preventScroll: true });
          });
        }} focusOnMount={!desk.initialEditor} controls={controls} desk={desk} />
        : <DraftSentence prompt={front && !controls.isI2VMode ? batchPromptLabel(front) : sentence} edit={edit} card={card} />}
    <div className={styles.status} inert={desk.changing || undefined}>
      <div ref={host} />
      <Readouts controls={controls} studio={studio} desk={desk} />
    </div>
    <SettingsLine controls={controls} studio={studio} desk={desk} />
    <Tools lineup={!!lineup} controls={controls} studio={studio} desk={desk} resumeDraft={() => { intent('edit'); setEditing(true); }} />
    <GenerateButton changing={desk.changing} lineup={!!lineup} controls={controls} disabled={studio.retryingPrepared || !model} />
  </div>;
}
