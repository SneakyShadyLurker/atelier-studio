import { useLayoutEffect, useMemo, useRef } from 'react';
import type { Studio } from '../app/useStudio';
import { useNowTick } from '../hooks/useNowTick';
import { useAtelierStore } from '../store/atelier';
import { Reader } from './strip/Strip';
import { archiveContents, openingPicture, stripScope } from './strip/useStripItems';
import { cut } from './scene/cuts';
import styles from './archive/Archive.module.css';

function readOnly() { /* An archive has no draft. */ }

export default function ArchiveView({ studio }: { studio: Studio }) {
  const { view, archiveQuery: history, archiveError, onArchiveRetry } = studio;
  const scope = stripScope(view, '');
  const replayFocusRef = useRef<string | null>(null);
  const now = useNowTick(60_000);
  const saved = useAtelierStore(state => state.stripAnchors.get(scope));
  const feed = useMemo(() => archiveContents(history.items, history.hasNextPage), [history.items, history.hasNextPage]);
  const empty = useRef<HTMLHeadingElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const retry = () => {
    replayFocusRef.current = scope;
    status.current?.focus({ preventScroll: true });
    onArchiveRetry();
  };
  const previous = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (history.items.length) {
      previous.current = scope;
      return;
    }
    // Empty archive removes the cache before refetching. Keep the focus
    // handoff across that loading state, until there is an actual destination.
    if (!empty.current || (previous.current !== scope && replayFocusRef.current !== scope)) return;
    previous.current = null;
    replayFocusRef.current = null;
    if (document.activeElement === document.body || document.activeElement === status.current) empty.current.focus({ preventScroll: true });
  }, [scope, history.items.length, history.isPending, history.isPaused, history.isError]);
  return <>
    <h2 className="srOnly">Archive</h2>
    {!history.items.length
      ? <div className={styles.empty} ref={status} tabIndex={-1} data-lit="">
        {history.isPaused ? <p role="status">You're offline. Pictures will load when you're back.</p>
          : history.isPending ? <p role="status">Loading archive</p>
          : history.isError ? <div role="status">{archiveError}<button type="button" onClick={retry}>Retry</button></div>
          : <h3 ref={node => {
            empty.current = node;
            return cut(node);
          }} tabIndex={-1} data-cut="wall">{view.kind === 'archive' && view.scope.kind !== 'all'
            ? 'Nothing archived in this scope.' : 'Nothing archived.'}</h3>}
      </div>
      : <Reader key={scope} studio={studio} scope={scope} feed={feed} start={openingPicture(feed, null, saved)}
          replayFocusRef={replayFocusRef} source="front" intent={readOnly} archiveTime={now} />}
  </>;
}
