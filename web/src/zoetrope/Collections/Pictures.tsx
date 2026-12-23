import type { Batch, DoneTile } from '@atelier/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { historyOpts } from '../../api/history';
import { I } from '../../components/icons/I';
import { useCachedThumb } from '../../hooks/useCachedMedia';
import type { AppView } from '../../store/atelier';
import styles from './index.module.css';

interface Picture {
  batch: Batch;
  tile: DoneTile;
}

function Thumbnail({ tile, selected }: { tile: DoneTile; selected: boolean }) {
  const src = useCachedThumb(tile.thumbUrl, tile.url);
  return <span data-selected={selected}>
    {src && <img alt="" src={src} draggable={false} decoding="async" />}
  </span>;
}

interface Props {
  name: string;
  scope: AppView;
  open: (picture?: Picture) => void;
}

function Preview({ name, scope, open, limit }: Props & { limit: number }) {
  // A row owns no paging or active-work timer. Read the newest page under
  // the feed's key, so opening the picture can use the very same batches.
  const query = useInfiniteQuery(historyOpts(scope, ''));
  const [picked, setPicked] = useState<string | null>(null);
  const pictures: Picture[] = [];
  for (const batch of query.data?.pages[0]?.items ?? []) {
    for (const tile of batch.tiles.toReversed()) {
      if (tile.status === 'done') pictures.push({ batch, tile });
      if (pictures.length >= limit) break;
    }
    if (pictures.length >= limit) break;
  }
  pictures.reverse();
  if (!pictures.length) {
    return query.isError
      ? <button className={styles.retry} type="button" onClick={() => { void query.refetch(); }}>
          <I.alert /> Retry pictures
        </button>
      : null;
  }
  const index = pictures.findIndex(({ tile }) => tile.id === picked);
  const current = index < 0 ? pictures.length - 1 : index;
  const active = pictures[current];
  return <button type="button" className={styles.strip}
    aria-label={`Open ${name}, picture ${String(current + 1)} of ${String(pictures.length)}, ${active?.batch.prompt.slice(0, 80) ?? ''}`}
    onBlur={() => { setPicked(null); }}
    onKeyDown={event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const next = Math.max(0, Math.min(pictures.length - 1, current + (event.key === 'ArrowLeft' ? -1 : 1)));
      setPicked(pictures[next]?.tile.id ?? null);
    }}
    onClick={event => {
      if (!event.detail) {
        open(active);
        return;
      }
      const node = event.currentTarget;
      const child = [...node.children].findIndex(item => item.contains(event.target as Node));
      open(node.matches(':hover') && !window.matchMedia('(hover: none)').matches ? pictures[child] : undefined);
    }}>
    {pictures.map(({ tile }, i) => <Thumbnail tile={tile} key={tile.id} selected={i === current} />)}
  </button>;
}

export function Pictures(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [limit, setLimit] = useState(16);
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const visible = new IntersectionObserver(entries => {
      setNear(entries.at(-1)?.isIntersecting === true);
    }, { root: node.closest('[data-collections-page]'), rootMargin: '200px 0px' });
    visible.observe(node);
    const resize = new ResizeObserver(() => {
      setLimit(Number(getComputedStyle(node).getPropertyValue('--pictures')) || 16);
    });
    resize.observe(node);
    return () => { resize.disconnect(); visible.disconnect(); };
  }, []);
  return <div ref={host} className={styles.pictures}>
    {near && <Preview {...props} limit={limit} />}
  </div>;
}
