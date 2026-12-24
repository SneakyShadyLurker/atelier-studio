import { useLayoutEffect, useRef } from 'react';
import { MAX_PROMPT_CHARS } from '@atelier/shared';
import { COMPOSER_PROMPT_ID } from '../../components/Composer';
import type { ComposerController } from '../../hooks/useComposerController';
import { isImeComposing } from '../../lib/ime';
import { useAtelierStore } from '../../store/atelier';
import type { Desk } from './useDesk';
import styles from './Compose.module.css';

export function SentenceEditor({ controls, desk, focusOnMount, leave }: { leave: () => void; focusOnMount: boolean; controls: ComposerController; desk: Desk }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const { isI2VMode, handleKeyDown, warmComposer } = controls;
  const value = isI2VMode ? desk.draft.motionPrompt ?? '' : desk.shown.body;
  const { sentence } = desk.shown;
  useLayoutEffect(() => {
    const node = field.current;
    if (!node || !focusOnMount) return;
    node.focus({ preventScroll: true });
    node.setSelectionRange(node.value.length, node.value.length);
  }, [isI2VMode, focusOnMount]);
  return <div className={styles.editing} data-sentence="">
    <textarea id={isI2VMode ? undefined : COMPOSER_PROMPT_ID} ref={field}
      rows={2} aria-label={isI2VMode ? 'Motion prompt' : 'Prompt'}
      value={value} autoCorrect="off" autoCapitalize="none" spellCheck
      placeholder={isI2VMode ? 'Describe camera motion, timing, and how the still should animate…' : 'Describe a picture'}
      onFocus={event => { warmComposer(event.currentTarget.value); }}
      onChange={event => {
        const text = event.currentTarget.value;
        const state = useAtelierStore.getState();
        state.setDraft(isI2VMode ? { motionPrompt: text } : { prompt: text });
        warmComposer(text);
      }}
      onKeyDown={event => {
        if (isImeComposing(event)) return;
        if (event.key === 'Escape') {
          event.stopPropagation();
          event.preventDefault();
          leave();
          return;
        }
        if (!event.repeat) handleKeyDown(event);
      }} />
    {!isI2VMode && sentence.text !== value && <span data-resolved="" className={styles.resolved}>{sentence.text}</span>}
    {value.length > MAX_PROMPT_CHARS && <span role="status">{value.length} / {MAX_PROMPT_CHARS} characters</span>}
  </div>;
}
