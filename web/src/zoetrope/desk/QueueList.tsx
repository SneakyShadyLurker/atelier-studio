import type { Studio } from '../../app/useStudio';
import { DialogShell } from '../../components/DialogShell';
import RollQueueList from '../../components/RollQueueList';
import type { ComposerController } from '../../hooks/useComposerController';
import type { Desk } from './useDesk';
import styles from './Compose.module.css';

export function QueueList({ studio, controls, desk }: { studio: Studio; controls: ComposerController; desk: Desk }) {
  const close = () => { controls.setQueueExpanded(false); };
  const { rollQueue, removeQueuedRoll, reorderQueuedRolls, clearRollQueue } = controls;
  const needsTarget = rollQueue.some(roll => !roll.submission);
  const blocked = desk.changing || controls.targetDisabled || desk.resumeBlocked
    || controls.isI2VMode || !!desk.model?.requiresKey;
  function resume() {
    if (needsTarget) {
      if (blocked || !desk.resume()) return;
    } else studio.resumeQueue();
    close();
  }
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
          : <button type="button" disabled={!rollQueue.some(roll => !roll.heldForRetry) || (needsTarget && blocked)} onClick={resume}>Resume</button>}
      </div>
      {rollQueue.length ? <RollQueueList rolls={rollQueue} onRemove={removeQueuedRoll}
        retryDisabled={studio.retryingPrepared} onRetry={id => { studio.resumeQueue(undefined, id); close(); }}
        onReorder={reorderQueuedRolls} onClear={clearRollQueue} variant="panel" ariaLabel="Composer roll-queue"
        targetContextLine={!needsTarget ? <span>Using saved settings</span>
          : blocked ? <span>{desk.problem ?? (controls.isI2VMode || desk.model?.requiresKey ? 'Choose an available image model.' : controls.statusMessage)}</span>
          : <span>{desk.model?.name}, {desk.ratio}, {controls.visibleCount} per prompt, {controls.refImages.length} {controls.refImages.length === 1 ? 'reference' : 'references'}</span>}
        pinnedHeaderRow={controls.promptHasContent ? <span>Current prompt, {desk.shown.sentence.text}</span> : undefined} />
        : <p>The queue is empty.</p>}
    </div>
  </DialogShell>;
}
