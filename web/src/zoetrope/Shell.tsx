import { useLayoutEffect, useState } from 'react';
import { StudioViews } from '../app/ClassicShell';
import type { Studio } from '../app/useStudio';
import { runWhenReachable } from '../lib/focus';
import { isFeedView } from '../lib/viewChrome';
import { APP_VIEW_COLLECTIONS, useAtelierStore } from '../store/atelier';
import styles from '../App.module.css';
import Collections from './Collections';
import { TopBar } from './TopBar';
import Strip from './strip/Strip';

export default function Shell({ studio }: { studio: Studio }) {
  const feed = useAtelierStore(state => isFeedView(state.view));
  const strip = isFeedView(studio.view);
  useLayoutEffect(() => {
    if (strip) useAtelierStore.getState().setComposerMinimized(true);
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
      <StudioViews studio={studio} strip={strip && <Strip studio={studio} />} collectionsPage={
        <Collections studio={studio} create={create} onStarted={() => { setCreate(false); }} />
      } />
    </>
  );
}
