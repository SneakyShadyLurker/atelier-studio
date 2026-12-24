import { runWhenReachable } from '../../lib/focus';
import { isFeedView } from '../../lib/viewChrome';
import type { ShownSentence } from '../../lib/commitRoll';
import { APP_VIEW_PROMPTS, APP_VIEW_UNSORTED, useAtelierStore, type ImageSeed, type LibraryVisit } from '../../store/atelier';

export function openLibrary(target?: LibraryVisit['target']) {
  const { view, q, lineup, followSubmissions, setView } = useAtelierStore.getState();
  if (view.kind === 'prompts' && target) {
    const origin = useAtelierStore.getState().libraryVisit ?? { view: APP_VIEW_UNSORTED, q: '', lineup: false };
    useAtelierStore.setState({ libraryVisit: { ...origin, target }, promptManagerTab: 'templates' });
    return;
  }
  if (!isFeedView(view)) return;
  followSubmissions(false);
  useAtelierStore.setState({
    libraryVisit: { view, q, lineup, imageSeed: useAtelierStore.getState().draft.imageSeed ?? null, ...(target ? { target } : {}) },
    promptManagerTab: 'templates',
  });
  setView(APP_VIEW_PROMPTS);
}

export function setLibraryImageSeed(imageSeed: ImageSeed) {
  const { libraryVisit } = useAtelierStore.getState();
  const origin = libraryVisit ?? { view: APP_VIEW_UNSORTED, q: '', lineup: false };
  useAtelierStore.setState({ libraryVisit: { ...origin, imageSeed } });
}

export function returnFromLibrary(shown?: ShownSentence, imageSeed?: ImageSeed) {
  const { libraryVisit, draft, setDraft, addToast, navigate, view } = useAtelierStore.getState();
  if (view.kind !== 'prompts' || (!libraryVisit && !shown)) return false;
  if (shown) {
    // Replace the prompt and its seed lock. References, model and the
    // running queue can change while the library is open.
    const { body, roll } = shown;
    setDraft({ prompt: body, roll, imageSeed });
    addToast('Prompt on the desk', 'soft', 8000, {
      label: 'Undo',
      onClick: () => {
        const state = useAtelierStore.getState();
        if (state.draft.roll !== roll || state.draft.prompt !== body || state.draft.imageSeed !== imageSeed) {
          state.addToast('The prompt has changed since then', 'soft');
          return;
        }
        state.setDraft({ prompt: draft.prompt, roll: draft.roll, imageSeed: draft.imageSeed });
      },
    });
  }
  useAtelierStore.setState({ libraryVisit: null, arriveWithRoll: !!shown });
  navigate(libraryVisit?.view ?? APP_VIEW_UNSORTED, libraryVisit?.q ?? '', libraryVisit?.lineup ?? false);
  if (!shown) runWhenReachable(() => {
    document.querySelector<HTMLElement>('[data-strip-target], [data-testid="canvas-scroller"]')?.focus({ preventScroll: true });
  });
  return true;
}
