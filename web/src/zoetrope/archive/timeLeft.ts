import { ARCHIVE_TTL_MS } from '@atelier/shared';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export function timeLeft(archivedAt: number, now: number) {
  const ms = Math.min(ARCHIVE_TTL_MS, archivedAt + ARCHIVE_TTL_MS - now);
  const fraction = Math.max(0, ms / ARCHIVE_TTL_MS);
  if (ms <= 0) return { fraction, label: 'Due for deletion' };
  if (ms < HOUR) return { fraction, label: 'Less than an hour left' };
  if (ms < 2 * DAY) {
    const hours = Math.floor(ms / HOUR);
    return { fraction, label: String(hours) + (hours === 1 ? ' hour left' : ' hours left') };
  }
  return { fraction, label: String(Math.floor(ms / DAY)) + ' days left' };
}
