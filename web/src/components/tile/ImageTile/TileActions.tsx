import type { TextModelsResponse } from '@atelier/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type ReactNode, type Ref } from 'react';
import { textModelKeys } from '../../../api/textModels';
import { goToTextModels } from '../../../lib/textModelsNav';
import TextModelNote from '../../TextModelNote';
import { I } from '../../icons/I';
import { focusSuccessor, lastTileSuccessor } from '../../../lib/focusSuccessor';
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
  tabIndex?: -1 | undefined;
  buttonRef?: Ref<HTMLButtonElement> | undefined;
}

export function TileActionButton({ className, label, tip, busyTip = 'Preparing…', icon, disabled, busy: externalBusy, onAction, buttonRef, tabIndex }: TileActionButtonProps) {
  const [pending, setPending] = useState(false);
  const busy = externalBusy ?? pending;
  return (
    <button
      ref={buttonRef}
      tabIndex={tabIndex}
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
export function TellStoryAction({ label, disabled, onTellStory, className, host, tabIndex }: {
  label: string;
  disabled: boolean;
  onTellStory: () => Promise<boolean>;
  className?: string;
  tabIndex?: -1 | undefined;
  host?: HTMLDialogElement | null;
}) {
  const queryClient = useQueryClient();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  return (
    <>
      <TileActionButton
        label={label}
        tabIndex={tabIndex}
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

export interface PictureActionsProps {
  index: number;
  disabled?: boolean;
  /** Show the Animate (image→video) action. Gated upstream by I2V availability. */
  canAnimate?: boolean;
  /** Show AI Storytelling for an eligible done still or video tail. */
  canTellStory?: boolean;
  /** Show Extend on a done standalone video or sequence tail. */
  canExtend?: boolean;
  extending?: boolean;
  /** Show the edit handoff for image models that accept reference images. */
  canEdit?: boolean;
  /** Show the Ephemera character-card action on a done image. */
  canCreateCard?: boolean;
  /** A card for this tile is in flight (store-owned, survives remounts). */
  creatingCard?: boolean;
  onOpen: () => void;
  onDownload: () => void;
  onDelete: () => void;
  /** Add this image to the composer as a reference for its source model. */
  onEdit?: (() => Promise<boolean>) | undefined;
  /** Hand this still off to the composer as an I2V source. Resolves when the
   *  source upload settles, so the button can show a local pending spinner. */
  onAnimate?: (() => Promise<boolean>) | undefined;
  onTellStory?: (() => Promise<boolean>) | undefined;
  onExtend?: (() => Promise<boolean>) | undefined;
  onCreateCard?: (() => Promise<boolean>) | undefined;
}

/** One action order and one set of names for the feed and the open picture. */
export function PictureActions({
  index, isVideo, returnToStrip, disabled = false, canAnimate = false, canTellStory = false, canExtend = false, extending = false, canEdit = false,
  canCreateCard = false, creatingCard = false, onOpen, onDownload, onDelete, onEdit, onAnimate, onTellStory, onExtend, onCreateCard,
}: PictureActionsProps & { isVideo: boolean; returnToStrip?: () => void }) {
  const tabIndex = returnToStrip ? -1 : undefined;
  return <>
    {canEdit && onEdit && !isVideo && (
      <TileActionButton tabIndex={tabIndex} label={`Edit image ${index + 1}`} tip="Edit" icon={<I.penLine />} disabled={disabled} onAction={onEdit} />
    )}
    {canAnimate && onAnimate && (
      <TileActionButton tabIndex={tabIndex} label={`Animate image ${index + 1}`} tip="Animate" icon={<I.film />} disabled={disabled} onAction={onAnimate} />
    )}
    {canExtend && onExtend && isVideo && (
      <TileActionButton tabIndex={tabIndex} label={`Extend video ${index + 1}`} tip="Extend" icon={<I.extend />} disabled={disabled} busy={extending} onAction={onExtend} />
    )}
    {canTellStory && onTellStory && (
      <TellStoryAction tabIndex={tabIndex} label={`Tell story from ${isVideo ? 'video' : 'image'} ${index + 1}`} disabled={disabled} onTellStory={onTellStory} />
    )}
    {canCreateCard && onCreateCard && !isVideo && (
      <TileActionButton tabIndex={tabIndex} label={`Create character card from image ${index + 1}`} tip="Character card" busyTip="Writing card…" icon={<I.card />} disabled={disabled} busy={creatingCard} onAction={onCreateCard} />
    )}
    <button type="button" tabIndex={tabIndex} className={buttons.tileAction} aria-label="Download tile" data-tip="Download" disabled={disabled} onClick={(event) => { event.stopPropagation(); onDownload(); }}>
      <I.download />
    </button>
    <button type="button" tabIndex={tabIndex} className={buttons.tileAction} aria-label="Archive tile" data-tip="Archive" disabled={disabled} onClick={(event) => {
      event.stopPropagation();
      if (returnToStrip) returnToStrip();
      else focusSuccessor(lastTileSuccessor(event.currentTarget));
      onDelete();
    }}>
      <I.archive />
    </button>
    <button type="button" tabIndex={tabIndex} className={buttons.tileAction} aria-label={`Expand tile ${index + 1}`} data-tip="Expand" data-tip-place="above-end" disabled={disabled} onClick={(event) => { event.stopPropagation(); event.currentTarget.focus({ preventScroll: true }); onOpen(); }}>
      <I.expand />
    </button>
  </>;
}
