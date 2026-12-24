import type { Batch, Model } from '@atelier/shared';
import { sourceUploadPending, supersedeSourceHandoffs } from '../../lib/composerSourceHandoff';
import { runWhenReachable } from '../../lib/focus';
import { isFeedView } from '../../lib/viewChrome';
import type { ShownSentence } from '../../lib/commitRoll';
import { modelSelectionPatch } from '../../lib/modelSelection';
import {
  APP_VIEW_PROMPTS, APP_VIEW_UNSORTED, holdUploadsForUndo, patchComposerDraft, useAtelierStore,
  type ComposerDraft, type ImageSeed, type LibraryVisit,
} from '../../store/atelier';
import { forkBatch } from '../desk/forkBatch';

export function openLibrary(target?: LibraryVisit['target'], front?: Batch) {
  const { view, q, lineup, followSubmissions, setView } = useAtelierStore.getState();
  if (view.kind === 'prompts' && target) {
    const origin = useAtelierStore.getState().libraryVisit ?? { view: APP_VIEW_UNSORTED, q: '', lineup: false };
    useAtelierStore.setState({ libraryVisit: { ...origin, target }, promptManagerTab: 'templates' });
    return;
  }
  if (!isFeedView(view)) return;
  followSubmissions(false);
  useAtelierStore.setState({
    libraryVisit: { view, q, lineup, ...(front ? { front } : {}), imageSeed: useAtelierStore.getState().draft.imageSeed ?? null, ...(target ? { target } : {}) },
    promptManagerTab: 'templates',
  });
  setView(APP_VIEW_PROMPTS);
}

export function setLibraryImageSeed(imageSeed: ImageSeed) {
  const { libraryVisit } = useAtelierStore.getState();
  const origin = libraryVisit ?? { view: APP_VIEW_UNSORTED, q: '', lineup: false };
  useAtelierStore.setState({ libraryVisit: { ...origin, imageSeed } });
}

export interface LibraryTarget {
  model: Model;
  replaceVideo?: boolean;
  front?: Batch;
  missing?: ReadonlySet<string>;
}

// A draining queue is independent of the desk. A newer edit, model change,
// upload or composition must outlive a late save and a stale Undo.
function deskFields({ rollQueue: _queue, brainstormBrief: _brief, brainstormCount: _count, storyOutline: _story, ...desk }: ComposerDraft) {
  return desk;
}

export function sameDesk(a: ComposerDraft, b: ComposerDraft) {
  const left = deskFields(a);
  const right = deskFields(b);
  const keys = Object.keys({ ...left, ...right }) as (keyof typeof left)[];
  return keys.every(key => left[key] === right[key]);
}

function installPrompt(before: ComposerDraft, shown: ShownSentence, imageSeed?: ImageSeed, target?: LibraryTarget) {
  const { addToast } = useAtelierStore.getState();
  if (sourceUploadPending() || before.refImages.some(ref => ref.status === 'uploading')) {
    addToast('Wait for your uploads to finish.', 'soft');
    return false;
  }
  const front = target?.front;
  const model = target?.model;
  // Copy the same settings as a first edit of the picture. Apply the
  // new text afterwards so an old composition cannot describe new words.
  const source = front && model ? forkBatch(before, front, { ...shown, body: front.prompt },
    new Map([[model.id, model]]), target.missing ?? new Set()).draft : before;
  const applied = patchComposerDraft(source, {
    // An effective model may only be a temporary host fallback. Preserve
    // preferences on an image draft. forkBatch already pins a copied model.
    ...(!front && target?.replaceVideo && model ? modelSelectionPatch(model.id, model) : {}),
    prompt: shown.body, roll: shown.roll, imageSeed,
  });
  const changedInputs = before.refImages !== applied.refImages;
  const release = holdUploadsForUndo([
    ...before.refImages.flatMap(ref => ref.serverId ? [ref.serverId] : []),
    ...(before.i2vSourceUploadId ? [before.i2vSourceUploadId] : []),
  ]);
  let restored = false;
  supersedeSourceHandoffs();
  useAtelierStore.setState({ draft: applied });
  const notice = target?.missing?.size ? 'Prompt on the desk. Deleted references were left out.' : 'Prompt on the desk';
  addToast(notice, 'soft', 8000, {
    label: 'Undo',
    onClick: () => {
      const current = useAtelierStore.getState().draft;
      if (!sameDesk(current, applied) || sourceUploadPending()) {
        addToast('The prompt has changed since then', 'soft');
        return;
      }
      restored = true;
      useAtelierStore.setState({ draft: {
        ...deskFields(before), rollQueue: current.rollQueue,
        ...(current.brainstormBrief !== undefined && { brainstormBrief: current.brainstormBrief }),
        ...(current.brainstormCount !== undefined && { brainstormCount: current.brainstormCount }),
        ...(current.storyOutline !== undefined && { storyOutline: current.storyOutline }),
      } });
      release();
    },
  }, () => {
    release();
    if (changedInputs && !restored) {
      for (const ref of before.refImages) {
        if (ref.previewUrl.startsWith('blob:')) URL.revokeObjectURL(ref.previewUrl);
      }
    }
  });
  return true;
}

export function returnFromLibrary(shown?: ShownSentence, imageSeed?: ImageSeed, target?: LibraryTarget) {
  const { libraryVisit, draft, navigate, view } = useAtelierStore.getState();
  if (view.kind !== 'prompts' || (!libraryVisit && !shown)) return false;
  if (shown && !installPrompt(draft, shown, imageSeed, target)) return false;
  useAtelierStore.setState({ libraryVisit: null, arriveWithRoll: !!shown });
  navigate(libraryVisit?.view ?? APP_VIEW_UNSORTED, libraryVisit?.q ?? '', libraryVisit?.lineup ?? false);
  if (!shown) runWhenReachable(() => {
    document.querySelector<HTMLElement>('[data-strip-target], [data-testid="canvas-scroller"]')?.focus({ preventScroll: true });
  });
  return true;
}
