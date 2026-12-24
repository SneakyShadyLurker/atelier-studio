import { useState, useEffect } from 'react';
import type { Studio } from '../../app/useStudio';
import { scopeTitle } from '../../lib/viewChrome';
import styles from './Strip.module.css';

/** Only offer the offline explanation when a read actually failed.
 * A false connection hint by itself never disables a working studio. */
interface ReadState {
  studio: Studio;
  returnFocus: () => void;
}

export function HistoryError({ studio, returnFocus }: ReadState) {
  const [offline, setOffline] = useState(() => !navigator.onLine);
  const retry = studio.onHistoryRetry;
  useEffect(() => {
    const disconnected = () => { setOffline(true); };
    const connected = () => {
      setOffline(false);
      retry();
    };
    window.addEventListener('offline', disconnected);
    window.addEventListener('online', connected);
    return () => {
      window.removeEventListener('offline', disconnected);
      window.removeEventListener('online', connected);
    };
  }, [retry]);
  return <p role="status">{offline ? "You're offline. Pictures will load when you're back."
    : <>{studio.historyError ?? "Your pictures didn't load."}<button type="button" onClick={() => { returnFocus(); retry(); }}>Retry</button></>}</p>;
}

export function EmptyMessage({ studio, returnFocus }: ReadState) {
  const { view, debouncedQ, collectionsQuery, historyQuery } = studio;
  if (historyQuery.isError) return <div className={styles.notice}><HistoryError studio={studio} returnFocus={returnFocus} /></div>;
  const scope = scopeTitle(view, collectionsQuery.data?.items ?? []);
  const q = debouncedQ.trim();
  const search = q.length > 64 ? q.slice(0, 63) + '…' : q;
  const message = search
    ? 'No pictures' + (view.kind === 'unsorted' ? '' : ' in ' + scope) + ' match “' + search + '”.'
    : view.kind === 'pinned' ? 'Pictures you pin show up here.'
    : view.kind === 'unsorted' && collectionsQuery.data?.summary.totalCount === 0
      ? 'Write a sentence to make your first picture.'
      : 'Nothing in ' + scope + ' yet.';
  return <p role="status" className={styles.notice}>{message}</p>;
}
