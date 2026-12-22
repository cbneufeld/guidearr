import { dayKey } from './schedule.js';
import { browserTimeZone, zonedDayKey, addCalendarDays, calendarDayLabel, formatInZone } from './timezone.js';

export const RELEASE_TYPES = { cinema: 'Cinema', digital: 'Digital', physical: 'Physical' };

// Exact aliases only: upstream studio names must never become URLs or SVG IDs.
const studioAliases = new Map();
for (const [id, names] of Object.entries({
  warner: ['Warner Bros.', 'Warner Bros', 'Warner Bros. Pictures', 'Warner Bros Pictures'],
  universal: ['Universal', 'Universal Pictures'],
  disney: ['Walt Disney Pictures', 'Walt Disney Productions', 'Disney'],
  sony: ['Sony Pictures', 'Sony Pictures Entertainment', 'Sony Pictures Releasing'],
  lionsgate: ['Lionsgate', 'Lionsgate Films'],
  a24: ['A24'],
  twentieth: ['20th Century Studios', '20th Century Fox', 'Twentieth Century Fox'],
  pixar: ['Pixar', 'Pixar Animation Studios'],
  dreamworks: ['DreamWorks Animation', 'DreamWorks Animation SKG'],
  focus: ['Focus Features'],
  searchlight: ['Searchlight Pictures', 'Fox Searchlight Pictures']
})) {
  for (const name of names) studioAliases.set(name.toLowerCase(), id);
}

export function studioBrand(name) {
  const label = typeof name === 'string' ? name.trim() : '';
  return { label, id: studioAliases.get(label.toLowerCase()) || null };
}

function studioMark(name, esc) {
  const brand = studioBrand(name);
  if (!brand.label) return '';
  return brand.id
    ? `<svg class="studio-logo" viewBox="0 0 120 44" role="img" aria-label="${esc(brand.label)}"><title>${esc(brand.label)}</title><use href="/studios.svg#${brand.id}"></use></svg>`
    : `<span class="studio-name">${esc(brand.label)}</span>`;
}

export function localReleaseDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const result = new Date(year, month - 1, day, 12);
  return dayKey(result) === value ? result : null;
}

export function groupMovieSchedule(data, config, now = new Date()) {
  if (!Array.isArray(data.movies) || !Array.isArray(data.events)) throw new Error('Invalid movie schedule');
  const timeZone = config.TIME_ZONE || browserTimeZone();
  const today = zonedDayKey(now, timeZone);
  const first = addCalendarDays(today, -config.DAYS_PAST);
  const last = addCalendarDays(today, config.DAYS_AHEAD);
  const movies = new Map(data.movies.map(movie => [movie.id, movie]));
  const days = new Map();
  const genres = new Map();
  for (const event of data.events) {
    const dt = localReleaseDate(event.date);
    const movie = movies.get(event.movieId);
    if (!dt || !movie || !Object.hasOwn(RELEASE_TYPES, event.type) || event.date < first || event.date > last) continue;
    if (!days.has(event.date)) days.set(event.date, []);
    days.get(event.date).push({ event, movie, dt });
    for (const genre of movie.genres || []) {
      const key = genre.toLowerCase();
      if (!genres.has(key)) genres.set(key, { display: genre, count: 0 });
      genres.get(key).count++;
    }
  }
  return { ...data, days, genres, timeZone };
}

export function filteredMovieDays(data, state) {
  const days = new Map();
  for (const [key, entries] of data.days) {
    const filtered = entries.filter(({ movie, event }) => state.types.has(event.type) &&
      (!state.genres.size || (movie.genres || []).some(genre => state.genres.has(genre.toLowerCase()))));
    if (filtered.length) days.set(key, filtered);
  }
  return days;
}

export function movieStatusLabel(movie, now = new Date(), timeZone = browserTimeZone()) {
  return movieStatusForDay(movie, zonedDayKey(now, timeZone));
}

function movieStatusForDay(movie, today) {
  const homeReleased = [movie.releases?.digital, movie.releases?.physical]
    .some(date => date && date <= today);
  const labels = {
    available: ['✓ In library', 'have'],
    queued: ['↓ Grabbed / queued', 'grab'],
    downloading: ['↓ Downloading', 'grab'],
    importing: ['◷ Waiting to import', 'grab'],
    attention: ['! Needs attention', 'issue'],
    missing: homeReleased ? ['○ Released — awaiting download', 'miss'] : ['◷ Waiting for home release', 'soon'],
    unknown: ['Status temporarily unavailable', 'miss'],
    waiting: [homeReleased ? '○ Release date reached — refresh for status' : '◷ Waiting for home release', 'soon']
  };
  const value = labels[movie.status] || labels.unknown;
  return { label: value[0], cls: value[1] };
}

export function movieSections(days, keys, esc, now = new Date(), timeZone = browserTimeZone()) {
  const today = zonedDayKey(now, timeZone);
  let html = '';
  for (const key of keys) {
    const entries = days.get(key);
    if (!entries?.length) continue;
    const isToday = key === today;
    const heading = (isToday ? 'Today · ' : '') +
      calendarDayLabel(key, { weekday: 'long', month: 'long', day: 'numeric' });
    html += `<section class="day-section"><div class="day-title${isToday ? ' hero' : ''}">
      <h2>${esc(heading)}</h2><span class="count">${entries.length} release${entries.length === 1 ? '' : 's'}</span></div><div class="cards">`;
    for (const { movie, event } of [...entries].sort((a, b) => a.movie.title.localeCompare(b.movie.title) || a.event.type.localeCompare(b.event.type))) {
      const status = movieStatusForDay(movie, today);
      const label = RELEASE_TYPES[event.type];
      html += `<article class="card movie-card" role="button" tabindex="0" data-movie-event="${esc(event.id)}"
        aria-haspopup="dialog" aria-controls="episode-dialog" aria-label="${esc(movie.title + ' — ' + label + ' release')}">
        ${movie.poster ? `<img class="poster" src="${esc(movie.poster)}" alt="" loading="lazy">` : '<div class="poster-placeholder" aria-hidden="true"></div>'}
        <div class="body"><div class="card-heading"><div class="meta">
          ${esc(movie.year || 'Movie')}<span class="ep">${movie.runtime ? esc(movie.runtime + ' min') : ''}</span>
          ${movie.studio ? `<span class="show-title movie-studio">${studioMark(movie.studio, esc)}</span>` : ''}
        </div><span class="card-network release-badge release-${event.type}">${label}</span></div>
        <h3>${esc(movie.title)}</h3><div class="desc">${esc(movie.overview || 'No description available yet.')}</div>
        <div class="status ${status.cls}">${esc(status.label)}</div></div></article>`;
    }
    html += '</div></section>';
  }
  return html;
}

export function movieDetail(entry, data, esc) {
  const { movie, event } = entry;
  const timeZone = data.timeZone || browserTimeZone();
  const status = movieStatusLabel(movie, new Date(), timeZone);
  const dateLabel = date => calendarDayLabel(date, {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
  });
  const fields = [
    ['Selected release', RELEASE_TYPES[event.type] + ' · ' + dateLabel(event.date)],
    ['Year', movie.year], ['Runtime', movie.runtime ? `${movie.runtime} minutes` : ''],
    ['Genres', movie.genres?.join(', ')], ['Certification', movie.certification], ['Studio', movie.studio],
    ...Object.entries(RELEASE_TYPES).map(([type, label]) => [label + ' release', dateLabel(movie.releases?.[type])])
  ].filter(([, value]) => value);
  return `<div class="detail-layout"><div class="detail-art">
    ${movie.poster ? `<img class="detail-poster" src="${esc(movie.poster)}" alt="${esc(movie.title)} poster">` : '<div class="detail-no-poster">No poster available</div>'}
    ${studioMark(movie.studio, esc)}
    <span class="card-network release-badge release-${event.type}">${RELEASE_TYPES[event.type]}</span>
    </div><div class="detail-body"><p class="detail-series">Movie${movie.year ? ' · ' + esc(movie.year) : ''}</p>
    <h2 id="episode-title">${esc(movie.title)}</h2><p class="detail-status ${status.cls}">${esc(status.label)}</p>
    ${data.stale ? '<p class="notice">Showing cached data; availability may have changed.</p>' : ''}
    <h3>Synopsis</h3><p id="episode-summary" class="detail-overview">${esc(movie.overview || 'No movie description available yet.')}</p>
    <dl class="detail-facts">${fields.map(([name, value]) => `<div><dt>${esc(name)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
    <p class="detail-updated">Release dates are calendar dates, not showtimes. Cinema release does not mean a download is available.</p>
    ${data.updatedAt ? `<p class="detail-updated">Status last checked ${esc(formatInZone(new Date(data.updatedAt), timeZone, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }))}. Use Refresh for updates.</p>` : ''}
    </div></div>`;
}

export function createMovieDemo(now = new Date(), timeZone = browserTimeZone()) {
  const today = zonedDayKey(now, timeZone);
  const date = offset => addCalendarDays(today, offset);
  const titles = ['Glass Harbour', 'The Last Orchard', 'Orbit Nine', 'Winter Roads', 'Paper Kingdom', 'North of Tomorrow'];
  const studios = ['Warner Bros. Pictures', 'Universal Pictures', 'Paramount Pictures', 'A24', 'Walt Disney Pictures', 'Lionsgate'];
  const statuses = ['available', 'downloading', 'queued', 'waiting', 'importing', 'attention'];
  const movies = titles.map((title, index) => ({
    id: index + 1, title, year: Number(today.slice(0, 4)), runtime: 98 + index * 7,
    overview: 'An unexpected discovery brings strangers together and changes the course of their lives.',
    studio: studios[index], genres: index % 2 ? ['Drama'] : ['Adventure', 'Mystery'],
    certification: 'PG-13', status: statuses[index],
    releases: { cinema: date(index * 4 - 7), digital: date(index * 4), physical: date(index * 4 + 5) },
    poster: 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"><rect width="300" height="450" fill="${['#3f3476', '#294f53', '#5a354e'][index % 3]}"/><circle cx="150" cy="170" r="85" fill="white" opacity=".1"/><text x="150" y="360" text-anchor="middle" fill="white" font-size="21" font-family="Arial">${title}</text></svg>`)
  }));
  return {
    movies,
    events: movies.flatMap(movie => Object.entries(movie.releases).map(([type, date]) => ({
      id: `${movie.id}:${type}:${date}`, movieId: movie.id, type, date
    }))),
    updatedAt: now.toISOString(), stale: false, queueAvailable: true
  };
}
