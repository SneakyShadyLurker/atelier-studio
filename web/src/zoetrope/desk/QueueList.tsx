import type { Studio } from '../../app/useStudio';
import { DialogShell } from '../../components/DialogShell';
import RollQueueList from '../../components/RollQueueList';
import type { ComposerController } from '../../hooks/useComposerController';
import type { Desk } from './useDesk';
import styles from './Compose.module.css';

export function QueueList({ studio, controls, desk }: { studio: Studio; controls: ComposerController; desk: Desk }) {
  const close = () => { controls.setQueueExpanded(false); };
  const { rollQueue, removeQueuedRoll, reorderQueuedRolls, clearRollQueue } = controls;
  return <DialogShell open={controls.queueExpanded} onCancel={close} label="Roll queue" restoreFocus={opener => {
    const host = opener.closest('[data-desk]');
    return () => {
      if (!host?.isConnected) return null;
      if (opener.isConnected) return opener;
      const fallback = host.matches('[data-collapsed]') ? '[data-fold]' : 'textarea, [data-edit-sentence], [aria-label="Expand composer"]';
      return host.querySelector<HTMLElement>(fallback);
    };
  }}>
    <div className={styles.panel}>
      <div className={styles.tools}>
        <button type="button" onClick={close}>Done</button>
        {controls.canStop ? <button type="button" onClick={studio.stopDraining}>Stop</button>
          : <button type="button" disabled={!rollQueue.length} onClick={() => { close(); studio.resumeQueue(); }}>Resume</button>}
      </div>
      {rollQueue.length ? <RollQueueList rolls={rollQueue} onRemove={removeQueuedRoll}
        onReorder={reorderQueuedRolls} onClear={clearRollQueue} variant="panel" ariaLabel="Composer roll-queue"
        targetContextLine={<span>{desk.model?.name}, {desk.ratio}, {controls.visibleCount} per prompt, {controls.refImages.length} {controls.refImages.length === 1 ? 'reference' : 'references'}</span>}
        pinnedHeaderRow={controls.promptHasContent ? <span>Current prompt, {desk.shown.sentence.text}</span> : undefined} />
        : <p>The queue is empty.</p>}
    </div>
  </DialogShell>;
}
