import { addTransitionType, memo, startTransition, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, ViewTransition } from 'react';
import { refImageThumbUrl } from '../../api/uploads';
import { useCachedMedia } from '../../hooks/useCachedMedia';
import { COMPOSER_BODY_UPDATE, COMPOSER_PARTS_TRANSITION, composerPartsReshaped } from '../../lib/composerMotion';
import { isImeComposing } from '../../lib/ime';
import { promptPickerAvailable } from '../../lib/modelSelection';
import { runWhenReachable } from '../../lib/focus';
import { goToTextModels } from '../../lib/textModelsNav';
import { useComposerViewportInsets } from '../../hooks/useComposerViewportInsets';
import { useIsPhone } from '../../hooks/useIsPhone';
import { useKeyboardScopeActive, useKeyboardScoped } from '../../hooks/useKeyboard';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useOutsidePointer } from '../../hooks/useOutsidePointer';
import type { Count } from '../../store/atelier';
import { useAtelierStore } from '../../store/atelier';
import { Disclosure } from '../Disclosure';
import { I } from '../icons/I';
import ChipSelect from './ChipSelect';
import { CollapsedBar } from './CollapsedBar';
import { registerComposerYield } from './composerYield';
import { protectPresses } from '../../lib/viewTransitionGuard';
import { useComposerIdleYield } from './useComposerIdleYield';
import { elementContainsPoint, useRootClickRescue } from './useRootClickRescue';
import { IdeogramComposition } from '../Moss/IdeogramComposition';
import { Composition } from '../Moss/Composition';
import EnhanceControl from './EnhanceControl';
import InFlightIndicator from './InFlightIndicator';
import { hostLabel, shortModelToken } from './modelToken';
import PromptPicker from '../PromptPicker';
import TextModelNote from '../TextModelNote';
import RatioChip from './RatioChip';
import DurationChip from './DurationChip';
import { ACCEPTED_REF_ACCEPT, RefImageRow } from './RefImageRow';
import RollQueueList from '../RollQueueList';
import { Meta } from '../Meta';
import buttons from '../../styles/buttons.module.css';
import styles from './index.module.css';
import { useComposerController, type ComposerProps } from '../../hooks/useComposerController';
export type { ComposerProps } from '../../hooks/useComposerController';

// The feed's row list (Canvas): batches and their tiles.
const FEED_ROWS_SELECTOR = '[data-virtualized="canvas"]';

export const COMPOSER_PROMPT_ID = 'atelier-composer-prompt';
const HOST_STATUS_WORDS = { online: 'Online', offline: 'Offline' } as const;

// The source still is shown at chip size, so it reads the upload's thumbnail
// through the session media cache instead of the full, no-store original.
function SourceStillThumb({ uploadId }: { uploadId: string }) {
  const { src } = useCachedMedia(refImageThumbUrl(uploadId));
  return <img src={src} alt="Source still" decoding="async" draggable={false} />;
}

function Composer(props: ComposerProps) {
  const {
  models,
  modelById,
  prompt,
  modelId,
  ratio,
  disabled = false,
  inFlightCap = 0,
  promptsEnabled = false,
  error = null,
  modelsPending = false,
  onPromptChange,
  onRatioChange,
  durationFrames,
  onDurationChange,
  onTellStory,
  onStopDraining = () => undefined,
  retryingPrepared = false,
  onRetryModels,
  } = props;
  const {
    composerFocused, setComposerFocused, typedRef, submittedRef, sourceUploading, promptPickerOpen,
    openPicker, closePicker, queueExpanded, setQueueExpanded, queuePanelId, rollQueue, resolving,
    preparing, aiFillActive, aiFillLabelById, draining, workRunning, canStop, removeQueuedRoll,
    reorderQueuedRolls, clearRollQueue, refImages, i2vSourceUploadId, motionPrompt, setDraft,
    addToast, textModelGate, enhanceButtonRef, tellStoryButtonRef, textNote, setTextNote,
    gateTextAction, selectedModel, localHostStatus, isI2VMode, isExtendMode, exitToImageModelId,
    isLocalPool, countLocked, visibleCount, maxRefImages, hasUploadingRefs, hasErrorRefs,
    requiredReference, refsUnsupported, refsOverCap, selectedModelOffline, promptHasContent,
    composerHasContent, warmComposer, generateDisabled, canSubmitNow, totalToFire,
    generateBaseLabel, showRollCount, modelOptions, submit, enhanceAvailable, canEnhanceNow,
    enhanceFrom, enhanceWorking, generateWorking, handleModelChange, handleKeyDown, enqueueFiles,
    uploadSourceStill, clearSourceStill, countOptions, handleCountChange, removeRef, canClear,
    clearAll, statusMessage, statusTone, dangerTint,
  } = useComposerController(props);
  const isPhone = useIsPhone();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const clipRef = useRef<HTMLDivElement | null>(null);
  const textRef = useRef<HTMLTextAreaElement | null>(null);
  const motionRef = useRef<HTMLTextAreaElement | null>(null);
  const sourceUploadRef = useRef<HTMLInputElement | null>(null);
  const collapsedExpandRef = useRef<HTMLButtonElement | null>(null);
  const goRef = useRef<HTMLButtonElement | null>(null);
  const stopRef = useRef<HTMLButtonElement | null>(null);
  const barGoRef = useRef<HTMLButtonElement | null>(null);
  const barStopRef = useRef<HTMLButtonElement | null>(null);
  const barEnhanceRef = useRef<HTMLButtonElement | null>(null);
  // Desktop yield guards that no render reads: the pointer resting over the
  // Composer and an IME composition in one of its fields.
  const pointerOverRef = useRef(false);
  const imeComposingRef = useRef(false);
  const motionPromptId = useId();
  const statusId = useId();
  const [dragActive, setDragActive] = useState(false);
  const pointerInsideRef = useRef(false);
  // Fields the reader has put a caret in since they mounted. A fresh field
  // reports its selection at 0 whatever it holds, so only these are trusted.
  const caretFieldsRef = useRef(new WeakSet<HTMLTextAreaElement>());
  const composerExpanded = useAtelierStore((state) => state.composerExpanded);
  const composerMinimized = useAtelierStore((state) => state.composerMinimized);
  const setComposerMinimized = useAtelierStore((state) => state.setComposerMinimized);
  const previousComposerExpanded = useRef(composerExpanded);
  const setComposerExpanded = useAtelierStore((state) => state.setComposerExpanded);
  // One render snapshot for the conditional parts (banner, ref chips, queue
  // chip and list, collapsed-bar badges, mode body): they render from it, so a
  // part mounts or unmounts in a Transition and its <ViewTransition> plays,
  // while the frame boundary in App.tsx interpolates the footprint. Typing
  // never touches it: the prompt is not in it. Handlers act on the live
  // queue and refs (a view transition holds the deferred commit). The commit
  // carries COMPOSER_PARTS_TRANSITION, the only type the frame and mode body
  // animate for (useDeferredValue cannot carry a type), and only when a part
  // appears or leaves (composerPartsReshaped), so neither a batch entering the
  // feed nor a press bumping the queue count captures the Composer, and
  // Generate stays pressable.
  const noModels = models.length === 0;
  const liveParts = useMemo(() => ({
    banner: noModels && !modelsPending ? (error ?? 'Models unavailable') : null,
    error,
    rollQueue,
    refImages,
    isI2VMode,
  }), [noModels, modelsPending, error, rollQueue, refImages, isI2VMode]);
  const [parts, setParts] = useState(liveParts);
  const scheduledPartsRef = useRef(liveParts);
  useEffect(() => {
    const drainRunning = useAtelierStore.getState().draining;
    const reshaped = composerPartsReshaped(scheduledPartsRef.current, liveParts, drainRunning);
    scheduledPartsRef.current = liveParts;
    // Even enter="none" can start a native view transition when its React
    // boundary mounts. A drain's take/restore/count commits own no motion:
    // keep them urgent, outside the document-wide capture preparation window.
    if (drainRunning && !reshaped) {
      setParts(liveParts);
      return;
    }
    startTransition(() => {
      if (reshaped) addTransitionType(COMPOSER_PARTS_TRANSITION);
      setParts(liveParts);
    });
  }, [liveParts]);
  const targetModelName = selectedModel?.name ?? 'selected model';
  const targetContextLine = (
    <Meta items={[
      `Will run on ${targetModelName}`,
      ratio,
      `×${String(visibleCount)}`,
      `${String(refImages.length)} ref${refImages.length === 1 ? '' : 's'}`,
    ]} />
  );
  useLayoutEffect(() => {
    const element = textRef.current;
    if (!element) return;
    if (typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content')) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, 180)}px`;
  }, [prompt, composerExpanded, composerMinimized]);

  useComposerViewportInsets(wrapRef);

  const forceExpanded = error != null;
  const collapsed = (isPhone ? !composerExpanded : composerMinimized) && !forceExpanded;
  const showingInventory = noModels || parts.banner !== null;
  const minimize = () => {
    setComposerMinimized(true);
    runWhenReachable(() => { collapsedExpandRef.current?.focus(); }, wrapRef.current);
  };
  useFocusTrap(wrapRef, {
    active: isPhone && composerExpanded,
    returnFocusTo: collapsedExpandRef,
    autoFocus: false,
  });
  const composerKeyboardActive = isPhone ? composerExpanded : composerFocused && !collapsed;
  // R24: the desktop Composer yields the viewport to the feed, text or not.
  // It stays while the reader is using it: an owned popover or dialog, an
  // upload, an IME composition, or (for scroll and idle) the
  // pointer resting on it. Only popover triggers count (ChipSelect,
  // Templates): a persistent disclosure such as the roll-queue expander must
  // not pin the composer open.
  const yieldBlocked = (pointerMatters: boolean): boolean => {
    const wrap = wrapRef.current;
    if (!wrap || isPhone || collapsed || forceExpanded) return true;
    if ((pointerMatters && pointerOverRef.current) || imeComposingRef.current) return true;
    if (hasUploadingRefs || sourceUploading || textNote !== null) return true;
    if (wrap.querySelector('[aria-haspopup][aria-expanded="true"]')) return true;
    const active = document.activeElement;
    return active instanceof Element && active.closest('dialog, [role="dialog"], [role="listbox"], [role="menu"]') !== null;
  };
  // Scroll and idle: focus inside the Composer moves to the collapsed bar,
  // as minimize() does; focus elsewhere stays where the reader put it.
  const yieldViewport = () => {
    if (yieldBlocked(true)) return;
    if (wrapRef.current?.contains(document.activeElement)) minimize();
    else setComposerMinimized(true);
  };
  // A press in the feed. "Outside" is decided by the pointer's point against
  // the Composer's box, not only the target: during a feed transition WebKit
  // hit-tests a press on the captured Composer through to the feed behind
  // it, and capture preparation delivers it to the root. The press then
  // places focus itself, so none is moved here.
  // A Composer holding a draft yields only to the feed's own rows (batches
  // and tiles): there the reader is looking at results. A press on a feed
  // state with nothing to view (the empty invitation, a load error's Retry),
  // the view header, the sidebar or a dialog leaves the draft in sight. An
  // empty Composer keeps yielding to any press outside it.
  const yieldToOutsidePress = (event: Event) => {
    const wrap = wrapRef.current;
    if (!wrap || yieldBlocked(false)) return;
    if (event instanceof MouseEvent && elementContainsPoint(wrap, event.clientX, event.clientY)) return;
    const target = event.target;
    const inFeedRows = target instanceof Element && target.closest(FEED_ROWS_SELECTOR) !== null;
    if (composerHasContent && !inFeedRows) return;
    setComposerMinimized(true);
  };
  useOutsidePointer([wrapRef], (event) => {
    // Let the collapse click start both size changes in one commit.
    if (event.target instanceof Element && event.target.closest('[data-sidebar-collapse]')) return;
    yieldToOutsidePress(event);
  }, { enabled: !isPhone && !collapsed && !forceExpanded });
  const onComposerYield = useEffectEvent((press?: MouseEvent) => {
    if (press) yieldToOutsidePress(press);
    else yieldViewport();
  });
  useEffect(() => registerComposerYield(onComposerYield), []);
  // Idle is not leaving: a caret resting in a field the reader has typed in
  // since the last submit, whose text is not what that submit sent, is the
  // reader composing the next prompt, however long the pause. A scroll or a
  // press on the feed still yields, and so does text that only sits there
  // (a draft never typed in, or edited back to what was sent).
  const composing = (): boolean => {
    const active = document.activeElement;
    if (!(active instanceof HTMLTextAreaElement) || active.value.trim().length === 0) return false;
    if (active === textRef.current) return typedRef.current.image && active.value !== submittedRef.current.image;
    if (active === motionRef.current) return typedRef.current.motion && active.value !== submittedRef.current.motion;
    return false;
  };
  useComposerIdleYield(wrapRef, !isPhone && !collapsed && !forceExpanded && workRunning, () => {
    if (!composing()) yieldViewport();
  });
  // Presses inside the dock reach it even while a view transition has it
  // captured (lib/viewTransitionGuard). Re-binds only when the inventory shell swaps.
  useEffect(() => {
    const wrap = wrapRef.current;
    return wrap ? protectPresses(wrap) : undefined;
  }, [showingInventory]);
  useKeyboardScopeActive('composer', composerKeyboardActive);
  useKeyboardScoped('composer', 'Escape', (event) => {
    // Escape during IME composition dismisses the candidate window, not us.
    if (event.defaultPrevented || isImeComposing(event)) return;
    if (!isPhone && !wrapRef.current?.contains(document.activeElement)) {
      // Focus left without a blur we saw (a focused control unmounted); drop
      // the scope so the next Escape reaches whoever owns it.
      setComposerFocused(false);
      return;
    }
    event.preventDefault();
    if (isPhone) setComposerExpanded(false);
    else minimize();
  }, composerKeyboardActive);
  // Keep the desktop keyboard scope tied to where focus actually is: a focused
  // control that unmounts moves focus to <body> with no focusout on the wrap.
  useEffect(() => {
    if (isPhone) return;
    const onFocusIn = (event: FocusEvent) => {
      const wrap = wrapRef.current;
      if (!wrap) return;
      setComposerFocused(event.target instanceof Node && wrap.contains(event.target));
    };
    document.addEventListener('focusin', onFocusIn);
    return () => { document.removeEventListener('focusin', onFocusIn); };
  }, [isPhone, setComposerFocused]);

  // Phone only: focus the textarea on expand and restore the stable
  // collapsed-bar control after an expanded→collapsed transition.
  // This covers every dismissal path, including App's scrim and Canvas's
  // scroll-collapse, whose callers do not have access to this local ref.
  useEffect(() => {
    if (!isPhone) {
      previousComposerExpanded.current = composerExpanded;
      return;
    }
    if (composerExpanded && !previousComposerExpanded.current) {
      const target = parts.isI2VMode ? motionRef.current : textRef.current;
      // The grid is still opening. Scrolling to its collapsed position
      // competes with the keyboard moving the visual viewport.
      runWhenReachable(() => {
        if (clipRef.current) clipRef.current.scrollTop = 0;
        target?.focus({ preventScroll: true });
      }, target);
    } else if (!composerExpanded && previousComposerExpanded.current) {
      collapsedExpandRef.current?.focus();
    }
    previousComposerExpanded.current = composerExpanded;
  }, [composerExpanded, isPhone, parts.isI2VMode]);

  // A short keyboard viewport can put the motion field below the fold.
  // Reveal it only inside the sheet on resize, leaving manual scroll alone.
  useEffect(() => {
    const clip = clipRef.current;
    if (!isPhone || collapsed || showingInventory || !clip) return;
    const observer = new ResizeObserver(() => {
      const field = parts.isI2VMode ? motionRef.current : textRef.current;
      if (!field || field !== document.activeElement || clip.scrollHeight <= clip.clientHeight) return;
      const bounds = clip.getBoundingClientRect();
      const rect = field.getBoundingClientRect();
      if (rect.top < bounds.top) clip.scrollTop += rect.top - bounds.top;
      else if (rect.bottom > bounds.bottom) clip.scrollTop += rect.bottom - bounds.bottom;
    });
    observer.observe(clip);
    return () => { observer.disconnect(); };
  }, [collapsed, showingInventory, isPhone, parts.isI2VMode]);

  // R25: a press on Generate or Stop survives the frames in which a view
  // transition's capture suspends hit-testing (the click lands on the root).
  useRootClickRescue([
    { ref: collapsed ? barStopRef : stopRef, active: canStop, activate: onStopDraining },
    { ref: collapsed ? barGoRef : goRef, active: canSubmitNow && !retryingPrepared, activate: submit },
    // Enhance is pressed repeatedly, and each fire starts the feed transition
    // that would swallow the next press.
    {
      ref: collapsed ? barEnhanceRef : enhanceButtonRef,
      active: canEnhanceNow,
      activate: () => { enhanceFrom(collapsed ? barEnhanceRef : enhanceButtonRef); },
    },
  ]);

  // A printable key on the focused collapsed bar: expand, focus the field
  // and type that one character where the caret was. The hidden field keeps
  // the selection it had when the Composer minimized, so typing resumes in
  // place and replaces a selection, as it would have in the open field. A
  // field the reader has not focused since it mounted has no caret of theirs
  // (it reports 0): there the character goes at the end.
  const typeIntoComposer = (character: string) => {
    const field = parts.isI2VMode ? motionRef.current : textRef.current;
    const value = parts.isI2VMode ? (motionPrompt ?? '') : prompt;
    const placed = field !== null && caretFieldsRef.current.has(field);
    const start = placed ? Math.min(field.selectionStart, value.length) : value.length;
    const end = placed ? Math.min(Math.max(field.selectionEnd, start), value.length) : value.length;
    const next = `${value.slice(0, start)}${character}${value.slice(end)}`;
    const caret = start + character.length;
    typedRef.current[parts.isI2VMode ? 'motion' : 'image'] = true;
    setComposerExpanded(true);
    if (parts.isI2VMode) setDraft({ motionPrompt: next });
    else onPromptChange(next);
    warmComposer(next);
    // React writes the new value before this microtask runs; a value write
    // moves the caret to the end, so the caret is placed after it.
    runWhenReachable(() => {
      const target = parts.isI2VMode ? motionRef.current : textRef.current;
      if (!target) return;
      target.focus({ preventScroll: isPhone });
      target.setSelectionRange(caret, caret);
    }, wrapRef.current);
  };

  // The failed-inventory banner stays (from the snapshot) until the deferred
  // render removes it, so it leaves through its boundary when models arrive.
  // Pending inventory swaps to the form at once: no transition at load.
  if (showingInventory) {
    return (
      <div ref={wrapRef} className={styles.wrap} id="atelier-composer" data-collapsed={collapsed ? 'true' : undefined}>
        <div className={`${styles.composer} ${styles.inventoryState}`}>
          {modelsPending && noModels ? (
            <div className={styles.inventoryLoading} role="status">
              <span>Loading models…</span>
            </div>
          ) : null}
          {parts.banner !== null ? (
            <ViewTransition default="none" enter="part-enter" exit="part-exit">
              <div className={styles.banner} role="alert">
                <span>{parts.banner}</span>
                <button type="button" className={styles.bannerAction} aria-label="Retry loading models" onClick={onRetryModels}>Retry</button>
              </div>
            </ViewTransition>
          ) : null}
        </div>
      </div>
    );
  }

  if (!selectedModel) return null;

  const collapseWithFocusReturn = () => {
    setComposerExpanded(false);
  };

  return (
    <div
      ref={wrapRef}
      className={`${styles.wrap} ${dragActive ? styles.dragActive : ''}`}
      id="atelier-composer"
      {...(collapsed ? { 'data-collapsed': 'true' } : {})}
      data-tone={collapsed && dangerTint ? 'danger' : undefined}
      onFocus={() => {
        setComposerFocused(true);
        warmComposer(prompt);
      }}
      onPointerEnter={() => { pointerOverRef.current = true; }}
      onPointerLeave={() => { pointerOverRef.current = false; }}
      onCompositionStart={() => { imeComposingRef.current = true; }}
      onCompositionEnd={() => { imeComposingRef.current = false; }}
      onPointerDownCapture={() => {
        // A press on non-focusable composer chrome blurs the textarea with a
        // null relatedTarget; remember the press so that blur is not read as
        // the operator leaving. Cleared on the next task, after blur has fired.
        pointerInsideRef.current = true;
        setTimeout(() => { pointerInsideRef.current = false; }, 0);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setComposerFocused(false);
        if (isPhone || collapsed || forceExpanded || composerHasContent) return;
        if (event.relatedTarget === null) {
          // Window blur, a press on composer chrome, or a control that just
          // disabled/unmounted itself (Clear after clearing, a removed ref chip)
          // all blur with no relatedTarget; none of them is the operator leaving.
          const source: unknown = event.target;
          const selfDisabled = source instanceof HTMLElement
            && ((source as HTMLElement & { disabled?: boolean }).disabled === true || !document.contains(source));
          if (!document.hasFocus() || pointerInsideRef.current || selfDisabled) return;
        }
        // Focus moving into a composer-owned popover (ChipSelect / PromptPicker
        // portal to body) or an App-level dialog opened from here (Tell Story)
        // is not the operator leaving the composer.
        if (event.currentTarget.contains(event.relatedTarget)
          || event.currentTarget.querySelector('[aria-haspopup][aria-expanded="true"]')
          || (event.relatedTarget instanceof Element && event.relatedTarget.closest('dialog, [role="dialog"]'))) return;
        setComposerMinimized(true);
      }}
      onDragEnter={(event) => {
        if (!isPhone && event.dataTransfer.types.includes('Files')) setComposerMinimized(false);
      }}
    >
      <div className={styles.compactSurface} inert={!collapsed} aria-hidden={!collapsed}>
        <CollapsedBar
          ref={collapsedExpandRef}
          prompt={isI2VMode ? (motionPrompt ?? '') : prompt}
          placeholder={isI2VMode ? 'Describe the motion…' : undefined}
          refCount={parts.isI2VMode ? (i2vSourceUploadId ? 1 : 0) : parts.refImages.length}
          queueLength={parts.rollQueue.length}
          canSubmit={canSubmitNow && !retryingPrepared}
          draining={canStop}
          onStop={onStopDraining}
          dangerTint={dangerTint}
          onExpand={() => {
            if (rollQueue.length > 0) setQueueExpanded(true);
            setComposerExpanded(true);
            if (!isPhone) {
              runWhenReachable(() => {
                const target = parts.isI2VMode ? motionRef.current : textRef.current;
                target?.focus();
              }, wrapRef.current);
            }
          }}
          onSubmit={submit}
          onType={typeIntoComposer}
          generateRef={barGoRef}
          stopRef={barStopRef}
          enhance={enhanceAvailable && promptHasContent ? {
            working: enhanceWorking,
            needsTextModel: textModelGate.availability === 'none',
            iconOnly: isPhone,
            onEnhance: () => { enhanceFrom(barEnhanceRef); },
            ref: barEnhanceRef,
          } : undefined}
        />
      </div>
      <div className={styles.expandedTrack} inert={collapsed} aria-hidden={collapsed}>
      <div className={styles.expandedClip} ref={clipRef}>
      <div
        className={`${styles.composer} ${parts.isI2VMode ? '' : styles.imageComposer}`}
        data-testid="composer-drop-surface"
        onDragEnter={(event) => {
          event.preventDefault();
          setDragActive(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
          setDragActive(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragActive(false);
          enqueueFiles(Array.from(event.dataTransfer.files));
        }}
        onPaste={(event) => {
          enqueueFiles(Array.from(event.clipboardData.files));
        }}
      >
        {!isPhone && (
          <button
            type="button"
            className={`${buttons.iconAction} ${styles.minimize}`}
            aria-label="Minimize composer"
            data-tip="Minimize"
            onClick={minimize}
          >
            <I.caret />
          </button>
        )}
        <button
          type="button"
          className={styles.collapseHandle}
          aria-label="Collapse composer"
          onClick={collapseWithFocusReturn}
        >
          <I.caret />
        </button>
        <RefImageRow
          {...(requiredReference ? { attachLabel: requiredReference } : {})}
          files={parts.refImages}
          maxRefImages={maxRefImages}
          onAdd={enqueueFiles}
          onRemove={(clientId) => {
            const ref = refImages.find((item) => item.clientId === clientId);
            if (ref) removeRef(ref);
          }}
          onCapReached={() => {
            addToast(`Maximum ${maxRefImages} reference image${maxRefImages === 1 ? '' : 's'}`, 'soft');
          }}
          disabled={disabled}
        />
        {/* The mode body: image and video fields cross-fade in one slot while
            the frame boundary (App.tsx) carries the footprint change. */}
        <ViewTransition default="none" update={COMPOSER_BODY_UPDATE}>
        {parts.isI2VMode ? (
          <div key="i2v" className={styles.videoPanel} data-zone="i2v">
            <div className={styles.sourceRow}>
              {i2vSourceUploadId ? (
                <div
                  className={styles.sourceThumb}
                  data-uploading={sourceUploading ? 'true' : undefined}
                  data-composing={resolving > 0 ? 'true' : undefined}
                >
                  <SourceStillThumb uploadId={i2vSourceUploadId} />
                  {sourceUploading && <span className={styles.sourceThumbSpinner} aria-hidden="true" />}
                  <button
                    type="button"
                    className={styles.sourceReplace}
                    aria-label="Replace source still"
                    data-tip="Replace"
                    disabled={disabled || sourceUploading}
                    onClick={() => { sourceUploadRef.current?.click(); }}
                  >
                    <I.image />
                  </button>
                  <button
                    type="button"
                    className={styles.sourceClear}
                    aria-label="Remove source still"
                    data-tip="Remove"
                    disabled={disabled || sourceUploading}
                    onClick={clearSourceStill}
                  >
                    <I.close />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className={styles.sourceAdd}
                  aria-label="Add source still"
                  aria-busy={sourceUploading || undefined}
                  data-tip="Add source still"
                  disabled={disabled || sourceUploading}
                  onClick={() => { sourceUploadRef.current?.click(); }}
                >
                  {sourceUploading ? <span className={styles.sourceThumbSpinner} aria-hidden="true" /> : <I.image />}
                </button>
              )}
              <div className={styles.sourceMeta}>
                <span className={styles.sourceTitle}>{isExtendMode ? 'Handoff frame' : 'Source still'}</span>
                <span className={styles.sourceHint} aria-live="polite">
                  {resolving > 0 && i2vSourceUploadId ? (
                    <span className={styles.composing}>Composing motion…</span>
                  ) : i2vSourceUploadId ? (
                    isExtendMode ? 'Last frame of the previous clip' : 'The frame to animate'
                  ) : sourceUploading ? (
                    'Uploading…'
                  ) : (
                    'Required: pick the frame to animate'
                  )}
                </span>
              </div>
              {exitToImageModelId && (
                <button
                  type="button"
                  className={`${styles.chip} ${styles.exitVideo}`}
                  aria-label="Back to image generation"
                  data-tip="Back to image generation"
                  disabled={disabled}
                  onClick={() => { handleModelChange(exitToImageModelId); }}
                >
                  <I.chevronLeft />
                  <span>Images</span>
                </button>
              )}
              <input
                ref={sourceUploadRef}
                className={styles.fileInput}
                type="file"
                accept={ACCEPTED_REF_ACCEPT}
                aria-label="Source still upload"
                onChange={(event) => {
                  uploadSourceStill(Array.from(event.target.files ?? [])).catch(() => undefined);
                  event.currentTarget.value = '';
                }}
              />
            </div>
            <label className={styles.motionField} htmlFor={motionPromptId}>
              <span className={styles.motionLabel}>Motion prompt</span>
              <textarea
                id={motionPromptId}
                ref={motionRef}
                aria-label="Motion prompt"
                className={styles.motionTextarea}
                value={motionPrompt ?? ''}
                placeholder="Describe camera motion, timing, and how the still should animate…"
                disabled={disabled}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck
                onChange={(event) => {
                  typedRef.current.motion = true;
                  setDraft({ motionPrompt: event.target.value });
                  warmComposer(event.target.value);
                }}
                onFocus={(event) => { caretFieldsRef.current.add(event.currentTarget); }}
                onKeyDown={handleKeyDown}
                rows={3}
              />
            </label>
          </div>
        ) : (
          <textarea
            key="image"
            id={COMPOSER_PROMPT_ID}
            ref={textRef}
            aria-label="Prompt"
            className={styles.textarea}
            value={prompt}
            placeholder="Describe an image…"
            disabled={disabled}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck
            onChange={(event) => {
              typedRef.current.image = true;
              onPromptChange(event.target.value);
              warmComposer(event.target.value);
            }}
            onFocus={(event) => { caretFieldsRef.current.add(event.currentTarget); }}
            onKeyDown={handleKeyDown}
            rows={1}
          />
        )}
        </ViewTransition>
        {parts.error ? (
          <ViewTransition default="none" enter="part-enter" exit="part-exit">
            <div className={styles.banner} role="alert">
              <span>{parts.error}</span>
              <button type="button" className={styles.bannerAction} aria-label="Retry loading models" onClick={onRetryModels}>Retry</button>
            </div>
          </ViewTransition>
        ) : null}

        {/* A drain takes and restores the whole queue on each pass. Like the
            frame's reshape gate, its parts must ignore those bookkeeping
            mounts/unmounts, so a capture cannot swallow a Generate press. */}
        {parts.rollQueue.length > 0 ? (
          <ViewTransition default="none" enter={draining ? 'none' : 'part-enter'} exit={draining ? 'none' : 'part-exit'}>
          <Disclosure
            id={queuePanelId}
            open={queueExpanded}
            className={styles.queueDisclosure}
            contentClassName={styles.queueDisclosureContent}
          >
            <RollQueueList
              rolls={parts.rollQueue}
              liveRolls={rollQueue}
              {...(props.onRetryRoll ? { onRetry: props.onRetryRoll, retryDisabled: retryingPrepared } : {})}
              onRemove={removeQueuedRoll}
              onReorder={reorderQueuedRolls}
              onClear={clearRollQueue}
              targetContextLine={targetContextLine}
              pinnedHeaderRow={promptHasContent ? (
                <>
                  <span aria-hidden="true">+</span>
                  <span>Current prompt</span>
                  <span>{prompt}</span>
                </>
              ) : undefined}
              variant="inline"
              ariaLabel="Composer roll-queue"
            />
          </Disclosure>
          </ViewTransition>
        ) : null}
        <div className={styles.footer}>
          <div className={styles.controls} data-zone="controls">
            {selectedModel.ideogramLayout && (
              <IdeogramComposition key={JSON.stringify([modelId, ratio, prompt, refImages.map((ref) => ref.serverId)])}
                modelId={modelId} ratio={ratio} prompt={prompt}
                references={refImages.flatMap((ref) => ref.serverId ? [ref.serverId] : [])}
                chip={styles.chip} disabled={disabled || refsUnsupported || refsOverCap || hasUploadingRefs || hasErrorRefs} />
            )}
            {selectedModel.mossLayout === true && !selectedModel.requiresReferenceImages && (
              <Composition key={JSON.stringify([modelId, ratio, prompt, selectedModel.mossLayout])}
                modelId={modelId} ratio={ratio} prompt={prompt}
                chip={styles.chip} disabled={disabled} />
            )}
            {promptPickerAvailable(promptsEnabled, selectedModel) && (
              <>
                <button
                  className={styles.chip}
                  type="button"
                  aria-label="Templates"
                  aria-haspopup="dialog"
                  aria-expanded={promptPickerOpen}
                  disabled={disabled}
                  onClick={() => { if (promptPickerOpen) { closePicker(); } else { openPicker(); } }}
                >
                  <I.library />
                  <span className={styles.chipVal}>Templates</span>
                  <I.caret className={styles.chipCaret} />
                </button>
                <PromptPicker
                  open={promptPickerOpen}
                  onClose={closePicker}
                  targetContextLine={targetContextLine}
                  modelOptions={modelOptions}
                  modelId={modelId}
                  onModelChange={handleModelChange}
                />
              </>
            )}
            {parts.rollQueue.length > 0 ? (
              <ViewTransition default="none" enter={draining ? 'none' : 'part-enter'} exit={draining ? 'none' : 'part-exit'}>
              <button
                type="button"
                className={styles.queueChip}
                aria-expanded={queueExpanded}
                aria-controls={queuePanelId}
                aria-label={`Roll queue, ${String(parts.rollQueue.length)} ${parts.rollQueue.length === 1 ? 'roll' : 'rolls'}`}
                data-tip="View or edit queued rolls"
                onClick={() => { setQueueExpanded((open) => !open); }}
              >
                <I.layers />
                <span className={styles.queueCount}>{parts.rollQueue.length}</span>
              </button>
              </ViewTransition>
            ) : null}
            {selectedModel.outputsVideo === true && onTellStory ? (
              <button
                ref={tellStoryButtonRef}
                type="button"
                className={buttons.ai}
                aria-haspopup="dialog"
                data-tip={textModelGate.availability === 'none' ? 'Needs a text model' : undefined}
                disabled={disabled}
                onClick={() => { gateTextAction('Tell Story', tellStoryButtonRef, onTellStory); }}
              >
                <I.sparkle aria-hidden="true" />
                Tell Story
              </button>
            ) : null}
            {textNote ? (
              <TextModelNote
                open
                action={textNote.action}
                anchorRef={textNote.anchorRef}
                escape="top-level"
                navigateToTextModels={goToTextModels}
                onClose={() => { setTextNote(null); }}
              />
            ) : null}
            <div className={styles.selectGroup}>
              <ChipSelect<string>
                ariaLabel="Model"
                iconLeft={<I.chip />}
                valueDisplay={selectedModel.backend === 'local' ? (
                  <span className={styles.localToken}>
                    <span>{shortModelToken(selectedModel)}</span>
                    {localHostStatus ? <span className={styles.hostDot} data-state={localHostStatus} aria-hidden="true" /> : null}
                  </span>
                ) : shortModelToken(selectedModel)}
                valueTitle={`${selectedModel.name}: ${selectedModel.backend}, ${selectedModel.backend === 'local' ? hostLabel(selectedModel.tag) : selectedModel.tag}${localHostStatus ? `, ${HOST_STATUS_WORDS[localHostStatus]}` : ''}, ${selectedModel.latency}`}
                options={modelOptions}
                value={modelId}
                disabled={disabled}
                onChange={handleModelChange}
              />
              <RatioChip
                supportedRatios={selectedModel.supportedRatios}
                value={ratio}
                disabled={disabled || isExtendMode}
                {...(isExtendMode ? { tip: 'Ratio is locked to the sequence' } : {})}
                onChange={onRatioChange}
              />
              {/*
                Video-only third axis. Sits between Ratio and Count so the row
                reads shape → length → quantity; on video rows Count is locked
                to x1, which keeps the row the same width as an image model's.
              */}
              {selectedModel.supportedDurations !== undefined && durationFrames !== undefined ? (
                <DurationChip
                  supportedDurations={selectedModel.supportedDurations}
                  value={durationFrames}
                  disabled={disabled}
                  onChange={onDurationChange}
                />
              ) : null}
              <ChipSelect<Count>
                ariaLabel="Count"
                valueDisplay={
                  countLocked ? (
                    <span className={styles.countLocked}>
                      ×1
                      <I.lock className={styles.countLockGlyph} aria-hidden="true" />
                    </span>
                  ) : `×${String(visibleCount)}`
                }
                options={countOptions}
                value={visibleCount}
                disabled={disabled || countLocked}
                {...(countLocked ? { tip: isLocalPool ? 'Local generation runs one tile at a time across all users' : 'This model starts one image per batch' } : {})}
                onChange={handleCountChange}
              />
            </div>
          </div>
          <div className={styles.dock} data-zone="dock">
            <button
              className={styles.clear}
              type="button"
              aria-label="Clear prompt and reference images"
              data-tip="Clear all"
              disabled={!canClear}
              onClick={clearAll}
            >
              Clear
            </button>
            {/* Stop sits beside Generate, never in its place: a press while
                the queue drains joins the queue, so Generate stays pressable
                for as long as the server holds rolls back at capacity. */}
            {canStop ? (
              <button
                ref={stopRef}
                className={styles.go}
                type="button"
                data-stop=""
                aria-label="Stop working through the queue"
                data-tip="Stop — keeps un-fired prompts in the queue"
                onClick={onStopDraining}
              >
                Stop
                <span className={styles.spinner} aria-hidden="true" />
              </button>
            ) : null}
            {/* Enhance sits immediately left of Generate in the spatially
                fixed dock: a button meant for repeated presses must not move
                when the controls zone wraps. */}
            {enhanceAvailable ? (
              <EnhanceControl
                working={enhanceWorking}
                disabled={!canEnhanceNow}
                needsTextModel={textModelGate.availability === 'none'}
                onEnhance={() => { enhanceFrom(enhanceButtonRef); }}
                enhanceRef={enhanceButtonRef}
              />
            ) : null}
            {retryingPrepared ? null : (
              <button
                ref={goRef}
                className={styles.go}
                type="button"
                aria-disabled={generateDisabled || undefined}
                aria-describedby={generateDisabled && statusMessage ? statusId : undefined}
                data-working={generateWorking ? '' : undefined}
                data-tip={selectedModelOffline ? `${selectedModel.name} is offline` : undefined}
                onClick={submit}
              >
                {generateBaseLabel}
                {showRollCount ? <>{' '}<span className={styles.goCount}>{totalToFire}</span></> : null}
                {generateWorking ? <span className={styles.spinner} aria-hidden="true" /> : null}
              </button>
            )}
          </div>
        </div>
        <div className={styles.statusRail}>
          {/* The help line: the shortcut hint (visual only; the live region
              stays the status message alone), then the dynamic status. */}
          <Meta className={styles.helpLine} items={[
            <span key="shortcut" className={styles.helpShortcut} aria-hidden="true">
              <kbd className={styles.kbd}>⌘</kbd><kbd className={styles.kbd}>↵</kbd> to generate
            </span>,
            <div
              key="status"
              id={statusId}
              className={styles.statusline}
              data-zone="status"
              role="status"
              aria-live="polite"
              {...(statusMessage ? { 'data-tone': statusTone } : {})}
            >
              {statusMessage}
            </div>,
          ]} />
          <div className={styles.activitySlot}>
            <InFlightIndicator
              pool={selectedModel.pool}
              cap={inFlightCap}
              modelById={modelById}
              preparing={preparing}
              aiFillActive={aiFillActive}
              labelById={aiFillLabelById}
            />
          </div>
        </div>
      </div>
      </div>
      </div>
    </div>
  );
}

export default memo(Composer);
