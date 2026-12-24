import type { Batch } from '@atelier/shared';
import type { ReactNode, RefObject } from 'react';
import { I } from '../icons/I';
import { sequenceActionAvailability } from '../../lib/videoSequences';
import OverflowMenu from '../OverflowMenu';
import { useIsPhone } from '../../hooks/useIsPhone';

export type BatchOverflowAction =
  | 'reviewMoss' | 'reroll' | 'reopen' | 'showPrompt' | 'copy' | 'saveTemplate' | 'pin' | 'move'
  | 'playMaster' | 'downloadMaster' | 'extendSequence' | 'discardSequenceTail' | 'cancelStory';

interface BatchOverflowMenuProps {
  batch: Batch;
  anchorRef: RefObject<HTMLElement | null>;
  open: boolean;
  promptsEnabled: boolean;
  readOnlyActions: boolean;
  i2vAvailable?: boolean;
  /** The header prompt is cut off: offer the full text (read-only, so never disabled). */
  ideogramReview?: boolean;
  mossReview?: boolean;
  promptTruncated?: boolean;
  /** Copy and pin already have their own buttons in the strip. */
  directActions?: boolean;
  onSelect: (action: BatchOverflowAction) => void;
  onClose: () => void;
}

type GroupKey = 'generate' | 'sequence' | 'prompt' | 'organize';

interface MenuItem {
  action: BatchOverflowAction;
  label: string;
  icon: ReactNode;
  group: GroupKey;
  show: boolean;
  disabled: boolean;
  chevron?: boolean;
  danger?: boolean;
}

const GROUP_ORDER: readonly { key: GroupKey; label: string }[] = [
  { key: 'generate', label: 'Generate' },
  { key: 'sequence', label: 'Sequence' },
  { key: 'prompt', label: 'Prompt' },
  { key: 'organize', label: 'Organize' },
];

/** Zero-allocation check matching `buildBatchOverflowGroups(...).length > 0`. */
export function hasBatchOverflowItems({
  batch, promptsEnabled, mossReview = false, i2vAvailable = false, promptTruncated = false, isPhone, directActions = false,
}: Pick<BatchOverflowMenuProps, 'batch' | 'promptsEnabled' | 'i2vAvailable' | 'ideogramReview' | 'mossReview' | 'promptTruncated' | 'directActions'> & { isPhone: boolean }): boolean {
  if (mossReview || promptsEnabled || promptTruncated || (!directActions && (isPhone || !batch.pinned))) return true;
  if (batch.story?.status === 'rendering') return true;
  const sequenceActions = sequenceActionAvailability(batch, i2vAvailable);
  return sequenceActions.playMaster || sequenceActions.downloadMaster || sequenceActions.extend || sequenceActions.discardTail;
}

export function buildBatchOverflowGroups({
  batch, promptsEnabled, readOnlyActions, ideogramReview, mossReview = false, i2vAvailable = false, promptTruncated = false, isPhone, directActions = false,
}: Pick<BatchOverflowMenuProps, 'batch' | 'promptsEnabled' | 'readOnlyActions' | 'i2vAvailable' | 'ideogramReview' | 'mossReview' | 'promptTruncated' | 'directActions'> & { isPhone: boolean }) {
  const hasTemplate = batch.provenance != null && batch.provenance.templateId !== null;
  const sequenceActions = sequenceActionAvailability(batch, i2vAvailable);

  const items: readonly MenuItem[] = [
    { action: 'reviewMoss', label: ideogramReview ? 'Review Ideogram images' : 'Review MOSS images', icon: <I.sparkle />, group: 'generate', show: mossReview, disabled: readOnlyActions },
    // The picker only exists behind the prompt-library gate, like Save below.
    { action: 'reopen', label: 'Reopen in picker', icon: <I.sparkle />, group: 'generate', show: hasTemplate && promptsEnabled, disabled: readOnlyActions },
    { action: 'playMaster', label: 'Play master', icon: <I.play />, group: 'sequence', show: sequenceActions.playMaster, disabled: false },
    { action: 'downloadMaster', label: 'Download master', icon: <I.download />, group: 'sequence', show: sequenceActions.downloadMaster, disabled: false },
    { action: 'extendSequence', label: 'Extend', icon: <I.extend />, group: 'sequence', show: sequenceActions.extend, disabled: readOnlyActions },
    { action: 'discardSequenceTail', label: 'Discard tail', icon: <I.trash />, group: 'sequence', show: sequenceActions.discardTail, disabled: readOnlyActions, danger: true },
    { action: 'cancelStory', label: 'Cancel story', icon: <I.close />, group: 'sequence', show: batch.story?.status === 'rendering', disabled: readOnlyActions, danger: true },
    { action: 'showPrompt', label: 'Show full prompt', icon: <I.expand />, group: 'prompt', show: promptTruncated, disabled: false },
    { action: 'copy', label: 'Copy prompt', icon: <I.copy />, group: 'prompt', show: !directActions && isPhone, disabled: !batch.prompt },
    { action: 'saveTemplate', label: 'Save to templates', icon: <I.library />, group: 'prompt', show: promptsEnabled, disabled: readOnlyActions || !batch.prompt },
    { action: 'pin', label: 'Pin batch', icon: <I.star />, group: 'organize', show: !directActions && !batch.pinned, disabled: readOnlyActions },
  ];

  return GROUP_ORDER
    .map((group) => ({ ...group, items: items.filter((item) => item.group === group.key && item.show) }))
    .filter((group) => group.items.length > 0);

}

export default function BatchOverflowMenu({
  batch, anchorRef, open, ideogramReview = false, mossReview = false, promptsEnabled, readOnlyActions, i2vAvailable = false, promptTruncated = false, directActions = false, onSelect, onClose,
}: BatchOverflowMenuProps) {
  const isPhone = useIsPhone();
  const groups = buildBatchOverflowGroups({ batch, ideogramReview, mossReview, promptsEnabled, readOnlyActions, i2vAvailable, promptTruncated, isPhone, directActions });
  return <OverflowMenu label="Batch actions" anchorRef={anchorRef} open={open && groups.length > 0} groups={groups} onSelect={onSelect} onClose={onClose} />;
}
