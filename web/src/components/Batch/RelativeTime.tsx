import { useState } from 'react';
import { useNowTick } from '../../hooks/useNowTick';

// One formatter for every row; constructing Intl.DateTimeFormat per render is
// the expensive part of toLocaleDateString.
const DATE_FORMAT = new Intl.DateTimeFormat(undefined, { dateStyle: 'short' });
const ONE_DAY_MS = 86_400_000;

function format(timestamp: number, now: number): string {
  const diff = (now - timestamp) / 1000;
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return DATE_FORMAT.format(timestamp);
}

// Isolating the 30s clock here means a tick re-renders only this label, not
// the whole BatchView header subtree (one leaf per visible batch). Historical
// rows older than 24h render a static calendar date and never subscribe to the
// 30s ticker. A bare text node on purpose: an inline wrapper changed the rail
// row's line box by a fraction of a pixel, which the virtualizer then measured.
export function RelativeTime({ timestamp }: { timestamp: number }) {
  const [initialNow] = useState(() => Date.now());
  const live = initialNow - timestamp < ONE_DAY_MS;
  const now = useNowTick(30_000, live);
  return <>{live ? format(timestamp, now) : DATE_FORMAT.format(timestamp)}</>;
}
