import { isVideoMime, type Batch, type DoneTile } from '@atelier/shared';
import { useCallback, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import type { Studio } from '../../app/useStudio';
import { PictureActions } from '../../components/tile/ImageTile/TileActions';
import { tileHandoffs } from '../../hooks/useBatchActions';
import { useExtendFromTile } from '../../hooks/useExtendFromTile';
import { findI2VModel } from '../../lib/i2v';
import { canExtendVideoTile } from '../../lib/videoSequences';
import { useAtelierStore } from '../../store/atelier';
import { stopFollowing } from './useStripFollow';
import type { StripDriver } from './driver';
import styles from './FrontActions.module.css';

interface Props {
  studio: Studio;
  batch: Batch;
  tile: DoneTile;
  index: number;
  driver: StripDriver;
  open: (id: string) => void;
  returnFocus: () => void;
}

/** Mount only at rest. The strip stays a single stop in the Tab order. */
export function FrontActions({ studio, batch, tile, index, driver, open, returnFocus }: Props) {
  const bar = useRef<HTMLDivElement>(null);
  const register = useCallback((node: HTMLDivElement | null) => {
    bar.current = node;
    driver.registerToolbar(node);
  }, [driver]);
  const video = isVideoMime(tile.mime);
  const i2v = findI2VModel(studio.modelById.values());
  const handoffs = tileHandoffs(batch, tile, i2v !== undefined);
  const { pendingTileId, extendFromTile } = useExtendFromTile();
  const creatingCard = useAtelierStore(state => state.cardPendingTileIds.has(tile.id));

  useLayoutEffect(() => {
    const node = bar.current;
    if (!node) return;
    // Hover alone must be dismissible, even with focus outside the strip.
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      const focused = node.contains(document.activeElement);
      if (!focused && !node.matches(':hover, [data-pointing]') && !node.parentElement?.querySelector('[data-front]:hover, [data-strip-target]:focus-visible')) return;
      if (focused) returnFocus();
      node.setAttribute('data-dismissed', '');
    };
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('keydown', escape);
      if (node.contains(document.activeElement)) returnFocus();
    };
  }, [returnFocus]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.target as Node) || event.altKey || event.metaKey || event.ctrlKey) return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'));
    const position = buttons.findIndex(button => button === event.target);
    if (position === -1) return;
    let next: number;
    switch (event.key) {
      case 'ArrowUp':
        event.preventDefault();
        returnFocus();
        return;
      case 'ArrowLeft': next = position - 1; break;
      case 'ArrowRight': next = position + 1; break;
      case 'Home': next = 0; break;
      case 'End': next = buttons.length - 1; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    buttons[next]?.focus({ preventScroll: true });
  }

  return <>
    <div ref={register} className={styles.bar} role="toolbar" data-actions-for={tile.id}
      aria-label={`Actions for picture ${index + 1} of ${batch.tiles.length}`} onKeyDown={onKeyDown}
      onClickCapture={event => {
        // A press that outlives the selection must never act on its successor.
        if (!event.currentTarget.contains(event.target as Node)) return;
        if (!driver.atRest || driver.position?.tileId !== tile.id ||
          (event.detail > 0 && event.currentTarget.parentElement?.hasAttribute('data-touch'))) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        // A picture action can open its own warning before the studio
        // handler runs. Keep that picture and the dialog opener together.
        if (event.target instanceof Element && event.target.closest('button')) stopFollowing();
      }}>
      <kbd aria-hidden="true">↓</kbd>
      <PictureActions index={index} isVideo={video} returnToStrip={returnFocus}
        canEdit={studio.modelById.get(batch.modelId)?.supportsReferenceImages === true && !video}
        canAnimate={!!i2v && !video} canTellStory={handoffs.story}
        canCreateCard={studio.ephemera.enabled && handoffs.card} creatingCard={creatingCard}
        canExtend={canExtendVideoTile(batch, tile, !!i2v)} extending={pendingTileId === tile.id}
        onOpen={() => { open(tile.id); }}
        onEdit={() => studio.handleEditTile(batch, tile)}
        onAnimate={() => studio.handleAnimateTile(batch, tile)}
        onTellStory={() => studio.handleTellStoryTile(batch, tile)}
        onCreateCard={() => studio.handleCreateCardTile(batch, tile)}
        onExtend={() => i2v ? extendFromTile(batch, tile, i2v, { focusMotion: true }) : Promise.resolve(false)}
        onDownload={() => { studio.handleTileAction('download', batch, tile); }}
        onDelete={() => { studio.handleTileAction('delete', batch, tile); }} />
    </div>
    <span id="picture-keys" className="srOnly">Left and Right change the picture. Down goes to its actions.</span>
  </>;
}
