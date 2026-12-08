import { browserTimeZone, zonedDayKey, addCalendarDays } from './timezone.js';

export const dayKey = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
  '-' + String(d.getDate()).padStart(2, '0');

export function groupSchedule(data, config, now = new Date()) {
  if (!Array.isArray(data.episodes)) throw new Error('Invalid schedule');
  const zone = config.TIME_ZONE || browserTimeZone();
  const today = zonedDayKey(now, zone);
  const start = addCalendarDays(today, -config.DAYS_PAST);
  const end = addCalendarDays(today, config.DAYS_AHEAD);
  const days = new Map();
  const networks = new Map();
  const genres = new Map();
  for (const ep of data.episodes) {
    const dt = new Date(ep.airDateUtc);
    if (!Number.isFinite(dt.getTime())) continue;
    const key = zonedDayKey(dt, zone);
    if (key < start || key > end) continue;
    if (!days.has(key)) days.set(key, []);
    days.get(key).push({ ep, dt });
    const network = ep.series?.network;
    if (network) {
      const lower = network.toLowerCase();
      if (!networks.has(lower)) networks.set(lower, { display: network, count: 0 });
      networks.get(lower).count++;
    }
    const seenGenres = new Set();
    for (const genre of (ep.series?.genres || [])) {
      if (typeof genre !== 'string' || !genre.trim()) continue;
      const display = genre.trim(), key = display.toLowerCase();
      if (seenGenres.has(key)) continue;
      seenGenres.add(key);
      if (!genres.has(key)) genres.set(key, { display, count: 0 });
      genres.get(key).count++;
    }
  }
  return { ...data, days, networks, genres };
}

export function episodeMatchesFilters(ep, state) {
  const networkMatches = !state.nets.size || state.nets.has(ep.series?.network?.toLowerCase());
  const genreMatches = !state.genres?.size || (ep.series?.genres || [])
    .some(genre => typeof genre === 'string' && state.genres.has(genre.trim().toLowerCase()));
  return networkMatches && genreMatches;
}

export function statusLabel(ep, now, formatTime) {
  const labels = {
    available: ['✓ In library', 'have'],
    queued: ['↓ Grabbed / queued', 'grab'],
    downloading: ['↓ Downloading', 'grab'],
    importing: ['◷ Waiting to import', 'grab'],
    attention: ['! Needs attention', 'issue'],
    missing: ['○ Aired — awaiting download', 'miss'],
    unknown: ['Status temporarily unavailable', 'miss']
  };
  // Time can move past an air date while the page/cache remains open.
  const air = new Date(ep.airDateUtc);
  const value = ep.status === 'waiting'
    ? (air <= now ? ['○ Aired — awaiting status refresh', 'miss'] :
      ['◷ Waiting to air · ' + formatTime(air), 'soon'])
    : labels[ep.status] || labels.unknown;
  return { label: value[0], cls: value[1] };
}
