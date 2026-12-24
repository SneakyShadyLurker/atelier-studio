import { useId, useRef, useState } from 'react';
import { runWhenReachable } from '../../lib/focus';
import { useRootClickRescue } from '../../components/Composer/useRootClickRescue';
import { useOutsidePointer } from '../../hooks/useOutsidePointer';
import type { Studio } from '../../app/useStudio';
import PromptPicker from '../../components/PromptPicker';
import TextModelNote from '../../components/TextModelNote';
import { I } from '../../components/icons/I';
import type { ComposerController } from '../../hooks/useComposerController';
import { promptPickerAvailable } from '../../lib/modelSelection';
import { goToTextModels } from '../../lib/textModelsNav';
import { useAtelierStore } from '../../store/atelier';
import { Attachments } from './Attachments';
import { useDeskPress } from './useDeskPress';
import { QueueList } from './QueueList';
import type { Desk } from './useDesk';
import styles from './Compose.module.css';

interface Props {
  lineup: boolean;
  studio: Studio;
  desk: Desk;
  controls: ComposerController;
  resumeDraft: () => void;
}

export function Tools({ lineup, studio, desk, controls, resumeDraft }: Props) {
  const {
    promptPickerOpen, closePicker, openPicker, modelOptions, handleModelChange, rollQueue, canStop,
    enhanceFrom, enhanceButtonRef, enhanceWorking, canEnhanceNow, enhanceAvailable, textModelGate,
    gateTextAction, tellStoryButtonRef, textNote, setTextNote, exitToImageModelId, isI2VMode,
  } = controls;
  const { model, modelId, shown, ratio, changeRoll } = desk;
  const storedDraft = useAtelierStore(state => !!state.draft.prompt || !!state.draft.motionPrompt || state.draft.refImages.length > 0);
  const choice = shown.sentence.parts.some(part => part.kind === 'word');
  const canRoll = shown.sentence.parts.some(part => part.kind === 'word' && !part.locked)
    || /\{\{(?:random|pick|roll):/i.test(shown.body);
  const pin = shown.roll.locks.length > 0;
  const [more, setMore] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const extra = useRef<HTMLDivElement>(null);
  const id = useId();
  const child = !!textNote || controls.queueExpanded;
  useOutsidePointer([trigger, extra], () => { setMore(false); }, { enabled: more && !child });
  const close = () => {
    if (!more) return;
    setMore(false);
    trigger.current?.focus({ preventScroll: true });
  };
  const enhancePress = useDeskPress(() => {
    if (!canEnhanceNow) return;
    if (textModelGate.availability === 'none') enhanceButtonRef.current?.focus({ preventScroll: true });
    else close();
    enhanceFrom(enhanceButtonRef);
  });
  const stop = useRef<HTMLButtonElement>(null);
  useRootClickRescue([
    { ref: stop, active: lineup && canStop, activate: () => { stop.current?.click(); } },
    { ref: enhanceButtonRef, active: lineup && canEnhanceNow, activate: () => { enhanceButtonRef.current?.click(); } },
  ]);
  return <div className={styles.tray}>
    <div className={styles.tools} data-desk-tools="">
      {desk.editing ? <button type="button" onClick={event => {
        const tray = event.currentTarget.parentElement;
        desk.setEditing(false);
        runWhenReachable(() => {
          tray?.querySelector<HTMLElement>('[data-edit-sentence], [aria-label="Expand composer"]')?.focus({ preventScroll: true });
        });
      }}>Done</button>
        : <>
          {(desk.front !== undefined || !storedDraft) && <button type="button" aria-label="Expand composer" data-tip="Edit your draft" onClick={resumeDraft}>
            {storedDraft ? <I.layers /> : <I.plus />}<span className={styles.wordLabel}>{desk.front && storedDraft ? 'Draft' : null}</span>
          </button>}
          {(desk.front !== undefined || storedDraft) && <button type="button" aria-label="Edit prompt" data-edit-sentence="" inert={desk.changing || undefined}
            data-tip={desk.front ? 'Edit this picture’s prompt' : 'Edit your draft'} onClick={desk.edit}>
            {desk.front ? <><I.pencil className={styles.shortIcon} /><span className={styles.wordLabel}>Edit</span></> : <I.pencil />}
          </button>}
        </>}
      <Attachments desk={desk} controls={controls} />
      {promptPickerAvailable(studio.promptsEnabled, model) && <>
        <button type="button" inert={desk.changing || undefined} aria-haspopup="dialog" aria-expanded={promptPickerOpen}
          onClick={() => { if (promptPickerOpen) closePicker(); else openPicker(); }} aria-label="Templates"><I.library className={styles.shortIcon} /><span className={styles.wordLabel}>Templates</span></button>
        <PromptPicker open={promptPickerOpen} onClose={closePicker} onUseTemplate={desk.useTemplate}
          modelId={modelId} onModelChange={handleModelChange} modelOptions={modelOptions}
          targetContextLine={<span>{model?.name}, {ratio}, {controls.visibleCount} per prompt</span>} />
      </>}
      <button ref={trigger} type="button" inert={desk.changing || undefined} className={styles.moreTools} aria-expanded={more}
        aria-controls={id} aria-label="More tools" data-queued={rollQueue.length > 0 || canStop || undefined}
        onClick={() => {
          if (more) { close(); return; }
          setMore(true);
          requestAnimationFrame(() => { extra.current?.querySelector('button')?.focus({ preventScroll: true }); });
        }}><I.more /></button>
      <div className={styles.extra} inert={desk.changing || undefined} id={id} ref={extra} data-open={more} onKeyDown={event => {
        if (!more || child || event.nativeEvent.isComposing || event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }} onBlur={event => {
        const next = event.relatedTarget;
        if (more && !child && next instanceof Node && !extra.current?.contains(next) && next !== trigger.current
          && !(next instanceof Element && next.closest('dialog, [role="dialog"]'))) setMore(false);
      }}>
        {canStop && <button ref={stop} type="button" onClick={() => { close(); studio.stopDraining(); }}>Stop</button>}
        {enhanceAvailable && <button type="button" data-enhance="" aria-label="Enhance and generate" ref={enhanceButtonRef}
          aria-disabled={!canEnhanceNow || undefined} aria-busy={enhanceWorking || undefined}
          data-tip={textModelGate.availability === 'none' ? 'Needs a text model' : 'Rewrite and generate'}
          {...enhancePress}>
          <I.sparkle /><span>Enhance</span>
        </button>}
        {choice && !isI2VMode && <>
          {more && !desk.editing && <button type="button" className={styles.wordsShortcut}
            onClick={event => {
              const all = event.currentTarget.closest('[data-desk]')?.querySelector<HTMLButtonElement>('[data-all-words]');
              close();
              all?.click();
            }}>Words</button>}
          {canRoll && <button type="button" onClick={() => { close(); desk.roll(); }}>Roll</button>}
          {pin && <button type="button" onClick={() => {
            close();
            changeRoll({
              templateId: shown.roll.templateId, seed: shown.roll.seed, locks: [],
              held: shown.sentence.parts.flatMap(item => item.kind === 'word' ? [item.address] : []),
              ...(shown.roll.literal ? { literal: shown.roll.literal } : {}),
            });
          }}>Unlock all</button>}
        </>}
        {model?.outputsVideo && <button type="button" ref={tellStoryButtonRef}
            data-tip={textModelGate.availability === 'none' ? 'Needs a text model' : undefined}
          aria-haspopup="dialog" onClick={event => {
            event.currentTarget.focus({ preventScroll: true });
            gateTextAction('Tell Story', tellStoryButtonRef, () => {
              if (desk.activate('setting')) studio.handleComposerTellStory(desk.ratio);
            });
          }}>Tell story</button>}
        {isI2VMode && exitToImageModelId && <button type="button" aria-label="Back to image generation"
          onClick={() => { close(); handleModelChange(exitToImageModelId); }}>Images</button>}
        {textNote && <TextModelNote open action={textNote.action} anchorRef={textNote.anchorRef}
          escape="top-level" navigateToTextModels={goToTextModels} onClose={() => { setTextNote(null); }} />}
        {rollQueue.length > 0 && <button type="button" aria-haspopup="dialog"
          onClick={event => {
            event.currentTarget.focus({ preventScroll: true });
            controls.setQueueExpanded(true);
          }}>Queue ({rollQueue.length})</button>}
        <QueueList studio={studio} controls={controls} desk={desk} />
        {!desk.front && controls.canClear && <button type="button" aria-label="Clear composer"
          onClick={() => { close(); desk.clearDraft(controls.clearAll); }}>Clear</button>}
      </div>
    </div>
  </div>;
}
