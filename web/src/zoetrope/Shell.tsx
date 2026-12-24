import type { Batch, DoneTile } from '@atelier/shared';
import { useCallback, useDeferredValue, useLayoutEffect, useRef, useState } from 'react';
import { requestComposerYield } from '../components/Composer/composerYield';
import { StudioViews } from '../app/ClassicShell';
import type { Studio } from '../app/useStudio';
import { MOTION_PROMPT_SELECTOR } from '../lib/composerSourceHandoff';
import { runWhenReachable } from '../lib/focus';
import { isFeedView } from '../lib/viewChrome';
import { APP_VIEW_COLLECTIONS, appViewEquals, useAtelierStore } from '../store/atelier';
import styles from '../App.module.css';
import Collections from './Collections';
import { TopBar } from './TopBar';
import { saveLineupChoice } from '../store/urlState';
import { stripScope } from './strip/useStripItems';
import Strip from './strip/Strip';

export default function Shell({ studio }: { studio: Studio }) {
  const feed = useAtelierStore(state => isFeedView(state.view));
  const requestedLineup = useAtelierStore(state => state.lineup);
  // A managed page clears the preference before its deferred view commits.
  // Keep the outgoing feed intact until that view is ready.
  const deferredLineup = useDeferredValue(requestedLineup);
  const lineup = studio.isViewPending ? deferredLineup : requestedLineup;
  const strip = isFeedView(studio.view) && !lineup;
  const { view, debouncedQ } = studio;
  const choosePicture = useCallback((batch: Batch, tile: DoneTile) => {
    const state = useAtelierStore.getState();
    if (!state.lineup || !appViewEquals(state.view, view) || state.q.trim() !== debouncedQ.trim()) return;
    saveLineupChoice(batch.id, tile.id);
    state.followSubmissions(false);
    state.rememberStrip(stripScope(view, debouncedQ), tile.id);
    state.navigate(view, state.q, false);
    runWhenReachable(() => { document.querySelector<HTMLElement>('[data-strip-target]')?.focus({ preventScroll: true }); });
  }, [view, debouncedQ]);
  // A scope reset expands the shared desktop Composer immediately. Keep
  // a folded strip folded even while the next feed is still deferred.
  useLayoutEffect(() => {
    if (!strip) return;
    return useAtelierStore.subscribe((next, previous) => {
      if (previous.composerMinimized && !next.composerMinimized && !next.composerExpanded
        && !next.lineup && isFeedView(next.view) && !appViewEquals(previous.view, next.view)) {
        next.setComposerMinimized(true);
      }
    });
  }, [strip]);
  // The shared Composer defers its mode change. The normal handoff can
  // run before its motion field exists. Finish it on the actual mount.
  const source = useAtelierStore(state => state.composerExpanded && !state.composerMinimized
    ? state.draft.i2vSourceUploadId : undefined);
  useLayoutEffect(() => {
    if (!source || !strip) return;
    const dock = document.getElementById('atelier-composer');
    if (!dock || dock.querySelector(MOTION_PROMPT_SELECTOR)) return;
    const opener = document.activeElement;
    const observer = new MutationObserver(() => {
      const field = dock.querySelector<HTMLElement>(MOTION_PROMPT_SELECTOR);
      if (!field) return;
      observer.disconnect();
      if (document.activeElement === opener || document.activeElement === document.body) {
        field.focus({ preventScroll: true });
      }
    });
    observer.observe(dock, { childList: true, subtree: true });
    return () => { observer.disconnect(); };
  }, [source, strip]);
  const inStrip = useRef(false);
  useLayoutEffect(() => {
    // Fold on entry. Within the strip the submit path can change scope
    // while the author is already typing the next prompt. Leave that
    // editor alone and let the mounted Composer guard other scope changes.
    if (strip && !inStrip.current) useAtelierStore.getState().setComposerMinimized(true);
    else if (strip && !document.activeElement?.closest('#atelier-composer')) requestComposerYield('strip');
    inStrip.current = strip;
  }, [strip, studio.stageKey]);
  const [create, setCreate] = useState(false);
  const openCollections = (newCollection: boolean) => {
    setCreate(newCollection);
    useAtelierStore.getState().navigate(APP_VIEW_COLLECTIONS, '');
  };
  return (
    <>
      <a
        className={styles.skipLink}
        href={feed ? '#atelier-composer' : '#atelier-content'}
        onClick={event => {
          event.preventDefault();
          if (feed) studio.setComposerExpanded(true);
          runWhenReachable(() => {
            document.querySelector<HTMLElement>(feed ? '#atelier-composer textarea' : '#atelier-content')?.focus();
          });
        }}
      >{feed ? 'Skip to composer' : 'Skip to content'}</a>
      <TopBar studio={studio} openCollections={openCollections} />
      <StudioViews studio={studio} onChoosePicture={lineup ? choosePicture : undefined} strip={strip && <Strip studio={studio} />} collectionsPage={
        <Collections studio={studio} create={create} onStarted={() => { setCreate(false); }} />
      } />
    </>
  );
}
