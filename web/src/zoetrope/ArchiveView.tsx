import { useLayoutEffect, useMemo, useRef } from 'react';
import type { Studio } from '../app/useStudio';
import { useNowTick } from '../hooks/useNowTick';
import { useAtelierStore } from '../store/atelier';
import { Reader } from './strip/Strip';
import { archiveContents, openingPicture, stripScope } from './strip/useStripItems';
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
  const previous = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (history.items.length) {
      previous.current = scope;
      return;
    }
    // Empty archive removes the cache before refetching. Keep the focus
    // handoff across that loading state, until there is an actual destination.
    if (previous.current !== scope || !empty.current) return;
    previous.current = null;
    if (document.activeElement === document.body) empty.current.focus({ preventScroll: true });
  }, [scope, history.items.length, history.isLoading, history.isError]);
  return <>
    <h2 className="srOnly">Archive</h2>
    {!history.items.length
      ? <div className={styles.empty}>
        {history.isLoading ? <p role="status">Loading archive</p>
          : history.isError ? <div role="status">{archiveError}<button type="button" onClick={onArchiveRetry}>Retry</button></div>
          : <h3 ref={empty} tabIndex={-1}>{view.kind === 'archive' && view.scope.kind !== 'all'
            ? 'Nothing archived in this scope.' : 'Nothing archived.'}</h3>}
      </div>
      : <Reader key={scope} studio={studio} scope={scope} feed={feed} start={openingPicture(feed, null, saved)}
          replayFocusRef={replayFocusRef} source="front" intent={readOnly} archiveTime={now} />}
  </>;
}
