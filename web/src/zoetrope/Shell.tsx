import type { Batch, DoneTile } from '@atelier/shared';
import { useCallback, useDeferredValue, useLayoutEffect, useState } from 'react';
import { StudioViews } from '../app/ClassicShell';
import type { Studio } from '../app/useStudio';
import { runWhenReachable } from '../lib/focus';
import { isFeedView } from '../lib/viewChrome';
import { APP_VIEW_COLLECTIONS, appViewEquals, useAtelierStore } from '../store/atelier';
import styles from '../App.module.css';
import Collections from './Collections';
import { TopBar } from './TopBar';
import { saveLineupChoice } from '../store/urlState';
import { stripScope } from './strip/useStripItems';
import Strip from './strip/Strip';
import ArchiveView from './ArchiveView';
import { LineupDesk } from './desk/LineupDesk';
import { sunrise } from './scene/motion';
import { Scene } from './scene/Scene';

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
  const [create, setCreate] = useState(false);
  const openCollections = (newCollection: boolean) => {
    setCreate(newCollection);
    useAtelierStore.getState().navigate(APP_VIEW_COLLECTIONS, '');
  };
  useLayoutEffect(sunrise, []);
  return (
    <>
      <Scene kind={strip || view.kind === 'archive' ? 'hall' : 'wall'} />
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
      <StudioViews studio={studio} desk={<LineupDesk studio={studio} />} onChoosePicture={lineup ? choosePicture : undefined} strip={view.kind === 'archive'
        ? <ArchiveView key={stripScope(view, '')} studio={studio} />
        : strip && <Strip studio={studio} />} collectionsPage={
        <Collections studio={studio} create={create} onStarted={() => { setCreate(false); }} />
      } />
    </>
  );
}
