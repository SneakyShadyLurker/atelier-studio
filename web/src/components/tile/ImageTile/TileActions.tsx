import type { TextModelsResponse } from '@atelier/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type ReactNode, type Ref } from 'react';
import { textModelKeys } from '../../../api/textModels';
import { goToTextModels } from '../../../lib/textModelsNav';
import TextModelNote from '../../TextModelNote';
import { I } from '../../icons/I';
import buttons from '../../../styles/buttons.module.css';
import styles from './index.module.css';

interface TileActionButtonProps {
  className?: string | undefined;
  label: string;
  tip: string;
  busyTip?: string;
  icon: ReactNode;
  disabled: boolean;
  /** Store-owned busy state. When omitted, the button tracks its own pending
   *  state across the returned promise and ignores re-entrant clicks. */
  busy?: boolean;
  onAction: () => Promise<boolean>;
  buttonRef?: Ref<HTMLButtonElement> | undefined;
}

export function TileActionButton({ className, label, tip, busyTip = 'Preparing…', icon, disabled, busy: externalBusy, onAction, buttonRef }: TileActionButtonProps) {
  const [pending, setPending] = useState(false);
  const busy = externalBusy ?? pending;
  return (
    <button
      ref={buttonRef}
      type="button"
      className={className ?? buttons.tileAction}
      aria-label={label}
      data-tip={busy ? busyTip : tip}
      aria-busy={busy || undefined}
      // Busy is aria-disabled, never `disabled`: a focused control that becomes
      // disabled drops keyboard focus to <body>.
      aria-disabled={busy || undefined}
      disabled={disabled}
      onClick={(event) => {
        // The tile frame is a button underneath; keep the click off it.
        event.stopPropagation();
        if (busy) return;
        if (externalBusy !== undefined) {
          void onAction();
          return;
        }
        setPending(true);
        void onAction().finally(() => { setPending(false); });
      }}
    >
      {busy ? <span className={styles.actionSpinner} aria-hidden="true" /> : icon}
    </button>
  );
}

/** Tile-level Tell Story runs the storytelling text task, so with no text model
 *  configured it opens the text-model note under itself (decision 3). Reads the
 *  already-populated query cache on click rather than subscribing every visible
 *  tile to two TanStack Query observers. */
export function TellStoryAction({ label, disabled, onTellStory, className, host }: {
  label: string;
  disabled: boolean;
  onTellStory: () => Promise<boolean>;
  className?: string;
  host?: HTMLDialogElement | null;
}) {
  const queryClient = useQueryClient();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  return (
    <>
      <TileActionButton
        label={label}
        className={className}
        tip="Tell Story"
        icon={<I.sparkle />}
        disabled={disabled}
        buttonRef={buttonRef}
        onAction={() => {
          const data = queryClient.getQueryData<TextModelsResponse>(textModelKeys.all());
          const list: unknown = data?.models;
          if (!Array.isArray(list) || list.length > 0) return onTellStory();
          setNoteOpen(true);
          return Promise.resolve(false);
        }}
      />
      {noteOpen ? (
        <TextModelNote
          open
          action="Tell Story"
          anchorRef={buttonRef}
          escape={host ? 'nested' : 'top-level'}
          portalHost={host}
          navigateToTextModels={goToTextModels}
          onClose={() => { setNoteOpen(false); }}
        />
      ) : null}
    </>
  );
}
