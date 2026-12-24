import { useRef, useState } from 'react';
import { EMPTY_COLLECTIONS, type Studio } from '../app/useStudio';
import { buildLibraryRows } from '../components/Sidebar/rows';
import { isFeedView, scopeTitle } from '../lib/viewChrome';
import { APP_VIEW_ARCHIVE, APP_VIEW_UNSORTED, appViewEquals, useAtelierStore, type AppView } from '../store/atelier';
import { stopFollowing } from './strip/useStripFollow';
import { MenuSheet, type Choice } from './MenuSheet';
import { cut } from './scene/cuts';
import styles from './TopBar.module.css';

const emptyCounts = { unsortedCount: 0, pinnedCount: 0, archivedUnsortedCount: 0, archivedPinnedCount: 0 };

export function ScopeMenu({ studio, view, onCreate }: { studio: Studio; view: AppView; onCreate: () => void }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const [last, setLast] = useState<AppView>(APP_VIEW_UNSORTED);
  const data = studio.collectionsQuery.data;
  const collections = data?.items ?? EMPTY_COLLECTIONS;
  const archive = view.kind === 'archive';
  const picture = isFeedView(view);
  if (picture && !appViewEquals(view, last)) setLast(view);
  const scope = archive || picture ? view
    : last.kind === 'collection' && !collections.some(item => item.id === last.id) ? APP_VIEW_UNSORTED : last;
  const title = scopeTitle(scope, collections);
  const choices: Choice[] = [];
  if (open) {
    const add = (target: AppView, label: string, count: number) => {
      choices.push({
        id: JSON.stringify(target), label, count, checked: appViewEquals(view, target),
        select: () => {
          stopFollowing();
          if (!appViewEquals(useAtelierStore.getState().view, target)) studio.selectView(target);
        },
      });
    };
    if (archive) add(APP_VIEW_ARCHIVE, 'Everything archived', studio.archivedCount);
    for (const row of buildLibraryRows(collections, data?.summary ?? emptyCounts, archive)) {
      if (row.kind === 'new') choices.push({ id: 'new', label: row.label, select: onCreate });
      else add(row.view, row.kind === 'collection' ? row.collection.name : row.label, row.count);
    }
  }
  return <>
    <button className={styles.scope} ref={node => {
      anchor.current = node;
      return cut(node);
    }} type="button" aria-label={'Scope, ' + title}
      aria-haspopup="menu" aria-expanded={open} onClick={() => { setOpen(true); }}>
      <span ref={cut} data-cut="">{title}</span><i ref={cut} className={styles.down} data-cut="shape" />
    </button>
    {open && <MenuSheet anchorRef={anchor} label={archive ? 'Archive scopes' : 'Picture scopes'}
      sections={[{ key: 'scopes', choices }]} close={() => { setOpen(false); }} />}
  </>;
}
