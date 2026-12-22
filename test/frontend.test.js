import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { groupSchedule, statusLabel, dayKey, episodeMatchesFilters } from '../public/schedule.js';
import { networkBrand } from '../public/networks.js';
import * as movieUI from '../public/movies.js';
import * as timezoneUI from '../public/timezone.js';

const config = { DAYS_PAST: 1, DAYS_AHEAD: 28 };

test('TV genres aggregate case-insensitively and combine with network filters', () => {
  const now = new Date();
  const episodes = [
    { id: 1, airDateUtc: now.toISOString(), series: { network: 'HBO', genres: ['Drama', 'drama', ' Mystery '] } },
    { id: 2, airDateUtc: now.toISOString(), series: { network: 'BBC One', genres: ['Drama'] } },
    { id: 3, airDateUtc: now.toISOString(), series: {} }
  ];
  const data = groupSchedule({ episodes }, config, now);
  assert.equal(data.genres.get('drama').count, 2);
  assert.equal(data.genres.get('mystery').display, 'Mystery');
  const state = { nets: new Set(['hbo']), genres: new Set(['drama']) };
  assert.equal(episodeMatchesFilters(episodes[0], state), true);
  assert.equal(episodeMatchesFilters(episodes[1], state), false);
  state.nets.clear();
  assert.equal(episodeMatchesFilters(episodes[1], state), true);
  assert.equal(episodeMatchesFilters(episodes[2], state), false);
  state.genres.add('comedy');
  assert.equal(episodeMatchesFilters(episodes[1], state), true);
  state.genres.clear();
  assert.equal(episodeMatchesFilters(episodes[2], state), true);
});

test('automatic browser-zone changes regroup loaded TV data without refetching or clearing filters', async () => {
  const { api, context, elements } = await ui({ now: '2026-12-09T12:00:00Z' });
  context.browserTimeZone = () => 'America/New_York';
  api.syncTimeZone();
  let requests = 0;
  const airDateUtc = '2026-12-10T00:30:00Z';
  context.fetch = async path => {
    requests++;
    return { ok: true, json: async () => path === '/api/mode' ? { demo: false } : {
      episodes: [{ id: 1, title: 'Boundary episode', airDateUtc, series: { title: 'Show', network: 'HBO', genres: ['Drama'] } }],
      updatedAt: new Date().toISOString()
    } };
  };
  await api.start();
  api.toggleNet('hbo');
  api.VIEW_STATES.tv.genres.add('drama');
  const oldDay = timezoneUI.zonedDayKey(new Date(airDateUtc), 'America/New_York');
  api.pickDay(oldDay);
  assert.match(elements.app.innerHTML, /Boundary episode/);
  assert.match(elements['time-zone'].innerHTML, /America\/New_York/);
  context.browserTimeZone = () => 'Asia/Tokyo';
  api.syncTimeZone();
  const newDay = timezoneUI.zonedDayKey(new Date(airDateUtc), 'Asia/Tokyo');
  assert.notEqual(oldDay, newDay);
  assert.ok(elements.sidebar.innerHTML.includes(`data-day="${newDay}"`));
  assert.match(elements['time-zone'].innerHTML, /Asia\/Tokyo/);
  assert.match(elements.app.innerHTML, /Boundary episode/);
  assert.equal(api.VIEW_STATES.tv.selDay, null);
  assert.ok(api.VIEW_STATES.tv.nets.has('hbo') && api.VIEW_STATES.tv.genres.has('drama'));
  assert.equal(requests, 2);
});

test('TV genre selections update cards/counts and survive collapsing and tab switches', async () => {
  const { api, context, elements } = await ui();
  const now = new Date().toISOString();
  context.fetch = async () => ({ ok: true, json: async () => ({
    episodes: [
      { id: 1, title: 'Drama episode', airDateUtc: now, series: { title: 'Drama show', network: 'HBO', genres: ['Drama'] } },
      { id: 2, title: 'Comedy episode', airDateUtc: now, series: { title: 'Comedy show', network: 'HBO', genres: ['Comedy'] } },
      { id: 3, title: 'BBC episode', airDateUtc: now, series: { title: 'BBC show', network: 'BBC One', genres: ['Drama'] } }
    ]
  }) });
  await api.load();
  api.toggleNet('hbo');
  const click = (dataset, attribute) => elements.sidebar.listeners.click({
    target: { closest: selector => selector === '[data-filter-summary]' ? null :
      ({ dataset, hasAttribute: name => name === attribute }) }
  });
  click({ genre: 'drama' }, 'data-genre');
  assert.match(elements.app.innerHTML, /Drama episode/);
  assert.doesNotMatch(elements.app.innerHTML, /Comedy episode|BBC episode/);
  assert.match(elements.tabs.innerHTML, /class="tcnt">1</);
  const section = { open: false, isConnected: true, container: elements.sidebar,
    dataset: { filterSection: 'genres', filterView: 'tv' } };
  elements.sidebar.listeners.toggle({ target: section });
  api.setTab('week');
  assert.match(elements.sidebar.innerHTML, /data-filter-section="genres" data-filter-view="tv">/);
  assert.ok(api.VIEW_STATES.tv.genres.has('drama'));
  await api.setView('movies');
  await api.setView('tv');
  assert.ok(api.VIEW_STATES.tv.genres.has('drama'));
  assert.ok(api.VIEW_STATES.tv.collapsed.has('genres'));
  assert.equal(api.VIEW_STATES.movies.genres.size, 0);
  click({ action: 'clear-genres' }, 'data-action');
  assert.equal(api.VIEW_STATES.tv.genres.size, 0);
  assert.match(elements.app.innerHTML, /Comedy episode/);
});

test('live schedule grouping uses local calendar days and case-insensitive network counts', () => {
  const now = new Date(2026, 11, 8, 12);
  const ep = (id, date, network) => ({ id, airDateUtc: date.toISOString(), series: { network } });
  const d = groupSchedule({ episodes: [
    ep(1, new Date(2026, 11, 7, 0), 'HBO'),
    ep(2, new Date(2026, 11, 8, 23), 'hbo'),
    ep(3, new Date(2027, 0, 5, 23, 59), 'BBC'),
    ep(4, new Date(2027, 0, 6, 0), 'Excluded'),
    { airDateUtc: 'invalid' }
  ] }, config, now);
  assert.equal(d.days.size, 3);
  assert.equal(d.networks.get('hbo').count, 2);
  assert.ok(!d.networks.has('excluded'));
  assert.equal(d.days.get(dayKey(new Date(2026, 11, 7)))[0].ep.id, 1);
  assert.equal(groupSchedule({ episodes: [] }, config, now).days.size, 0);
});

test('movie cards and details escape untrusted titles, synopsis and metadata', () => {
  const escape = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const data = movieUI.createMovieDemo();
  const movie = data.movies[0];
  movie.title = '<script>bad()</script>';
  movie.overview = '<img src=x onerror="bad()">';
  movie.studio = 'Studio" onclick="bad()';
  movie.genres = ['<svg onload="bad()">'];
  const grouped = movieUI.groupMovieSchedule(data, config);
  const html = movieUI.movieSections(grouped.days, [...grouped.days.keys()], escape);
  const details = movieUI.movieDetail({ movie, event: data.events.find(event => event.movieId === movie.id) }, data, escape);
  for (const source of [html, details]) {
    assert.doesNotMatch(source, /<script>|<img src=x|<svg onload=/);
    assert.match(source, /&lt;script&gt;/);
  }
});

test('movie calendar preserves date-only releases and distinguishes multiple release events', () => {
  const now = new Date(2026, 11, 8, 12);
  const data = movieUI.groupMovieSchedule({
    movies: [{ id: 1, title: 'Movie', genres: ['Drama'] }],
    events: [
      { id: '1:digital:2026-12-08', movieId: 1, type: 'digital', date: '2026-12-08' },
      { id: '1:physical:2026-12-08', movieId: 1, type: 'physical', date: '2026-12-08' },
      { id: '1:cinema:2026-12-09', movieId: 1, type: 'cinema', date: '2026-12-09' }
    ]
  }, config, now);
  assert.equal(data.days.get('2026-12-08').length, 2);
  assert.equal(dayKey(data.days.get('2026-12-08')[0].dt), '2026-12-08');
  const state = { types: new Set(['digital', 'physical']), genres: new Set() };
  assert.equal(movieUI.filteredMovieDays(data, state).size, 1);
  state.types.add('cinema');
  assert.equal(movieUI.filteredMovieDays(data, state).size, 2);
  state.genres.add('comedy');
  assert.equal(movieUI.filteredMovieDays(data, state).size, 0);
  assert.equal(movieUI.localReleaseDate('2026-02-30'), null);
  assert.equal(movieUI.localReleaseDate('2026-12-08T00:00:00Z'), null);
});

test('movie demo renders release-specific cards and details without changing TV filters', async () => {
  const { api, elements } = await ui();
  api.CONFIG.DEMO = true;
  await api.load();
  api.toggleNet('hbo');
  await api.setView('movies');
  assert.match(elements.app.innerHTML, /Glass Harbour/);
  assert.match(elements.app.innerHTML, /release-digital/);
  assert.doesNotMatch(elements.app.innerHTML, /class="card-network release-badge release-cinema"/);
  assert.match(elements.sidebar.innerHTML, /Release types/);
  assert.match(elements.sidebar.innerHTML, /Genres/);
  assert.doesNotMatch(elements.sidebar.innerHTML, /Networks &amp; Streamers/);
  const date = dayKey(new Date());
  api.openMovie(`1:digital:${date}`);
  assert.equal(elements['episode-dialog'].open, true);
  assert.match(elements['episode-detail'].innerHTML, /Synopsis/);
  assert.match(elements['episode-detail'].innerHTML, /Digital release/);
  assert.match(elements['episode-detail'].innerHTML, /Physical release/);
  assert.doesNotMatch(elements['episode-detail'].innerHTML, /Air time|Season \d/);
  await api.setView('tv');
  assert.equal(elements['episode-dialog'].open, false);
  assert.match(elements.app.innerHTML, /Showing only: HBO/);
  assert.ok(api.VIEW_STATES.tv.nets.has('hbo'));
  await api.setView('movies');
  assert.ok(api.VIEW_STATES.movies.types.has('digital'));
});

test('unconfigured Movies shows setup without fetching Radarr or breaking TV', async () => {
  const { api, context, elements } = await ui();
  const paths = [];
  context.fetch = async path => {
    paths.push(path);
    return { ok: true, json: async () => path === '/api/mode' ? { demo: false, moviesConfigured: false } :
      { episodes: [], updatedAt: new Date().toISOString() } };
  };
  await api.start();
  await api.setView('movies');
  assert.match(elements.app.innerHTML, /Connect your movies/);
  assert.ok(!paths.includes('/api/movies'));
  await api.setView('tv');
  assert.match(elements.app.innerHTML, /No episodes scheduled/);
  assert.equal(paths.length, 2);
});

test('late movie responses cannot overwrite TV and switching back reuses the loaded snapshot', async () => {
  const { api, context, elements } = await ui();
  let releaseMovie;
  let movieRequests = 0;
  context.fetch = async path => {
    if (path === '/api/movies') {
      movieRequests++;
      return new Promise(resolve => { releaseMovie = () => resolve({ ok: true, json: async () => movieUI.createMovieDemo() }); });
    }
    return { ok: true, json: async () => path === '/api/mode' ? { demo: false, moviesConfigured: true } :
      { episodes: [], updatedAt: new Date().toISOString() } };
  };
  await api.start();
  const request = api.setView('movies');
  await api.setView('tv');
  releaseMovie();
  await request;
  assert.match(elements.app.innerHTML, /No episodes scheduled/);
  await api.setView('movies');
  assert.match(elements.app.innerHTML, /Glass Harbour/);
  assert.equal(movieRequests, 1);
});

test('movie failure and explicit Refresh remain isolated from the TV cache', async () => {
  const { api, context, elements } = await ui();
  let movieRequests = 0;
  context.fetch = async path => {
    if (path === '/api/movies') { movieRequests++; throw new Error('private-radarr-address'); }
    return { ok: true, json: async () => path === '/api/mode' ? { demo: false, moviesConfigured: true } :
      { episodes: [], updatedAt: new Date().toISOString() } };
  };
  await api.start();
  await api.setView('movies');
  assert.match(elements.app.innerHTML, /Movies are temporarily unavailable/);
  assert.doesNotMatch(elements.app.innerHTML, /private-radarr-address/);
  await api.load();
  assert.equal(movieRequests, 2);
  await api.setView('tv');
  assert.match(elements.app.innerHTML, /No episodes scheduled/);
});

test('network aliases resolve only to local allowlisted graphics with safe unknown badges', async () => {
  assert.equal(networkBrand('ABC (US)').id, 'abc');
  assert.equal(networkBrand('ABC TV').id, 'abcau');
  assert.equal(networkBrand('Apple TV+').id, 'appletv');
  assert.equal(networkBrand('Disney+').id, 'disney');
  assert.equal(networkBrand('HBO Max').id, 'hbomax');
  assert.equal(networkBrand('Max').id, 'max');
  assert.equal(networkBrand('  nEtFlIx  ').id, 'netflix');
  assert.equal(networkBrand('Paramount+ with Showtime').id, 'paramountshowtime');
  assert.equal(networkBrand('Unknown Network').initials, 'UN');
  assert.equal(networkBrand('https://evil.example/icon.svg').id, null);
  const sprite = await readFile(new URL('../public/networks.svg', import.meta.url), 'utf8');
  for (const name of ['HBO', 'BBC One', 'Hulu', 'Sky Arts', 'U&Alibi', '5', 'PBS']) {
    assert.ok(sprite.includes(`id="${networkBrand(name).id}"`));
  }
  assert.doesNotMatch(sprite, /<script|<image|<foreignObject|href=|https?:\/\/(?!www\.w3\.org)/i);
});

test('movie studio logos use exact local aliases, with honest text fallbacks', () => {
  const escape = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  assert.equal(movieUI.studioBrand('  WARNER BROS. PICTURES ').id, 'warner');
  assert.equal(movieUI.studioBrand('Universal Pictures').id, 'universal');
  assert.equal(movieUI.studioBrand('Walt Disney Pictures').id, 'disney');
  for (const name of ['Unknown Pictures', 'https://evil.example/logo.svg', 'A24 impostor', undefined]) {
    assert.equal(movieUI.studioBrand(name).id, null);
  }
  const data = movieUI.createMovieDemo();
  const movie = data.movies[0];
  const event = data.events.find(event => event.movieId === movie.id);
  const render = () => {
    const grouped = movieUI.groupMovieSchedule(data, config);
    return [
      movieUI.movieSections(grouped.days, [...grouped.days.keys()], escape),
      movieUI.movieDetail({ movie, event }, data, escape)
    ];
  };
  for (const html of render()) {
    assert.match(html, /class="studio-logo"[^>]*role="img"[^>]*aria-label="Warner Bros\. Pictures"/);
    assert.match(html, /<use href="\/studios\.svg#warner">/);
    assert.match(html, /release-digital|release-cinema/);
  }
  movie.studio = 'Independent <Studio> "test"';
  for (const html of render()) {
    assert.match(html, /class="studio-name">Independent &lt;Studio&gt; &quot;test&quot;<\/span>/);
    assert.doesNotMatch(html, /studios\.svg#Independent/);
  }
  movie.studio = '';
  assert.doesNotMatch(movieUI.movieDetail({ movie, event }, data, escape), /studio-logo|studio-name/);
});

test('episode details open from cards, show full safe metadata, and restore focus on close', async () => {
  const { api, elements } = await ui();
  api.CONFIG.DEMO = true;
  await api.load();
  assert.match(elements.app.innerHTML, /role="button" tabindex="0" data-episode=/);
  assert.match(elements.app.innerHTML, /class="card-heading"/);
  assert.match(elements.app.innerHTML, /class="card-network" title="AMC"/);
  assert.doesNotMatch(elements.app.innerHTML, /class="net"/);
  assert.match(elements.sidebar.innerHTML, /class="network-name">HBO</);
  assert.doesNotMatch(elements.sidebar.innerHTML, /networks\.svg|network-logo/);
  const trigger = { isConnected: true, focused: false, focus() { this.focused = true; } };
  elements.app.listeners.click({ target: { closest: () => ({ ...trigger, dataset: { episode: '1000' } }) } });
  assert.equal(elements['episode-dialog'].open, true);
  assert.match(elements['episode-detail'].innerHTML, /Golden Hour/);
  assert.match(elements['episode-detail'].innerHTML, /45 minutes/);
  assert.match(elements['episode-detail'].innerHTML, /Drama/);
  assert.match(elements['episode-detail'].innerHTML, /TV-14/);
  assert.match(elements['episode-detail'].innerHTML, /multi-car pileup/);
  elements['episode-close'].listeners.click();
  assert.equal(elements['episode-dialog'].open, false);
  api.openEpisode(1000, trigger);
  let prevented = false;
  elements['episode-dialog'].listeners.cancel({ preventDefault() { prevented = true; } });
  assert.ok(prevented && trigger.focused);
  assert.equal(elements['episode-dialog'].open, false);
  elements.app.listeners.keydown({ key: ' ', preventDefault() {}, target: { closest: () => ({ dataset: { episode: '1000' } }) } });
  assert.equal(elements['episode-dialog'].open, true);
  api.closeEpisode();
});

test('modal escapes long upstream descriptions and handles missing optional details', async () => {
  const { api, context, elements } = await ui();
  const description = '<img src=x onerror="alert(1)">' + 'Full episode description. '.repeat(250);
  context.fetch = async () => ({ ok: true, json: async () => ({
    episodes: [{ id: 8, seasonNumber: 1, episodeNumber: 8, title: 'Episode',
      overview: description, series: { title: '<script>bad</script>' },
      airDateUtc: new Date().toISOString(), status: 'unknown' }]
  }) });
  await api.load();
  api.openEpisode(8);
  assert.ok(!elements['episode-detail'].innerHTML.includes('<script>'));
  assert.match(elements['episode-detail'].innerHTML, /&lt;img/);
  assert.ok(elements['episode-detail'].innerHTML.includes('Full episode description. '.repeat(250)));
  assert.match(elements['episode-detail'].innerHTML, /No poster available/);
  assert.match(elements['episode-detail'].innerHTML, /Status temporarily unavailable/);
  api.closeEpisode();
  api.openEpisode(999);
  assert.equal(elements['episode-dialog'].open, false);
});

test('initial visit and explicit Refresh are the only schedule fetch triggers', async () => {
  const { api, context, elements } = await ui();
  let requests = 0;
  context.fetch = async path => {
    requests++;
    return { ok: true, json: async () => path === '/api/mode' ? { demo: false } :
      { episodes: [], updatedAt: new Date().toISOString() } };
  };
  await api.start();
  assert.equal(requests, 2);
  await elements.refresh.listeners.click();
  assert.equal(requests, 3);
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /setInterval|setTimeout|location\.reload/);
});

test('all public status codes render fixed safe labels, including stale waiting states', () => {
  for (const status of ['available', 'queued', 'downloading', 'importing', 'attention', 'missing', 'unknown']) {
    const result = statusLabel({ status }, new Date(), () => '20:00');
    assert.ok(result.label.length > 4);
    assert.ok(['have', 'grab', 'issue', 'miss'].includes(result.cls));
  }
  assert.match(statusLabel({ status: 'waiting', airDateUtc: '2099-01-01' }, new Date(), () => '20:00').label, /Waiting to air/);
  assert.match(statusLabel({ status: 'waiting', airDateUtc: '2000-01-01' }, new Date(), () => '').label, /awaiting status refresh/);
});

// Lightweight DOM harness for rendering/events. This is not a visual browser test.
async function ui({ storage, now } = {}) {
  const encode = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  class Element {
    innerHTML = '';
    listeners = {};
    open = false;
    isConnected = true;
    focused = false;
    dataset = {};
    scrollTop = 0;
    classList = { add() {}, remove() {} };
    set textContent(value) { this.innerHTML = encode(value); }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    replaceChildren() { this.innerHTML = ''; }
    showModal() { this.open = true; }
    close() { this.open = false; this.listeners.close?.(); }
    focus() { this.focused = true; }
    getBoundingClientRect() { return { left: 20, right: 800, top: 20, bottom: 600 }; }
    querySelectorAll() { return []; }
    contains(element) { return element?.container === this; }
  }
  const elements = Object.fromEntries(['app', 'sidebar', 'tabs', 'refresh', 'range', 'mode',
    'episode-dialog', 'episode-detail', 'episode-close', 'media-tabs', 'time-zone', 'week-start'].map(id => [id, new Element()]));
  const source = (await readFile(new URL('../public/app.js', import.meta.url), 'utf8'))
    .replace(/^import .*;$/gm, '').replace(/start\(\);\s*$/, '');
  const context = vm.createContext({
    document: { getElementById: id => elements[id], createElement: () => new Element(), body: new Element() },
    groupSchedule, statusLabel, episodeMatchesFilters, networkBrand, AbortSignal, ...movieUI, ...timezoneUI,
    localStorage: storage,
    ...(now ? {
      Date: class extends Date {
        constructor(...args) { super(...(args.length ? args : [now])); }
        static now() { return new Date(now).getTime(); }
      },
      browserTimeZone: () => 'UTC',
      tabDateRange: (tab, options) => timezoneUI.tabDateRange(tab, options, new Date(now)),
      groupSchedule: (data, options) => groupSchedule(data, options, new Date(now)),
      groupMovieSchedule: (data, options) => movieUI.groupMovieSchedule(data, options, new Date(now))
    } : {}),
    setInterval() { throw new Error('Automatic polling must not be scheduled'); },
    fetch: async () => { throw new Error('No mock response'); }
  });
  vm.runInContext(source + '\nglobalThis.ui = { start, load, setView, syncTimeZone, openMovie, openEpisode, closeEpisode, setTab, pickDay, toggleNet, clearNets, CONFIG, VIEW_STATES };', context);
  return { context, elements, api: context.ui };
}

test('renders compute three tab ranges once and filter TV entries only once', async () => {
  const { api, context } = await ui({ now: '2026-12-12T12:00:00Z' });
  const episodes = Array.from({ length: 35 }, (_, id) => ({
    id, title: `Episode ${id}`, airDateUtc: `${timezoneUI.addCalendarDays('2026-12-06', id)}T12:00:00Z`,
    series: { title: 'Show', network: 'HBO' }
  }));
  context.fetch = async path => ({ ok: true, json: async () =>
    path === '/api/mode' ? { moviesConfigured: true } :
    path === '/api/movies' ? movieUI.createMovieDemo(new Date('2026-12-12T12:00:00Z'), 'UTC') : { episodes } });
  await api.start();
  let matches = 0;
  context.episodeMatchesFilters = (ep, state) => { matches++; return episodeMatchesFilters(ep, state); };
  const calls = [];
  context.tabDateRange = (tab, options, now) => {
    calls.push({ tab, now });
    return timezoneUI.tabDateRange(tab, options, now);
  };
  api.setTab('week');
  assert.equal(matches, episodes.length);
  assert.deepEqual(calls.map(call => call.tab), ['week', 'nextweek', 'later']);
  assert.ok(calls.every(call => call.now === calls[0].now), 'All ranges must share a render timestamp');
  calls.length = 0;
  await api.setView('movies');
  assert.deepEqual(calls.map(call => call.tab), ['week', 'nextweek', 'later']);
  assert.ok(calls.every(call => call.now === calls[0].now));
});

test('movie rendering computes the current viewer day only once', async () => {
  let dayLookups = 0;
  const source = (await readFile(new URL('../public/movies.js', import.meta.url), 'utf8'))
    .replace(/^import .*;$/gm, '').replace(/\bexport /g, '');
  const context = vm.createContext({
    dayKey, ...timezoneUI,
    zonedDayKey: (...args) => { dayLookups++; return timezoneUI.zonedDayKey(...args); }
  });
  vm.runInContext(source + '\nglobalThis.renderMovies = movieSections;', context);
  const now = new Date('2026-12-12T12:00:00Z');
  const data = movieUI.groupMovieSchedule(movieUI.createMovieDemo(now, 'UTC'), config, now);
  const keys = [...data.days.keys()];
  const actual = context.renderMovies(data.days, keys, String, now, 'UTC');
  assert.equal(dayLookups, 1);
  assert.equal(actual, movieUI.movieSections(data.days, keys, String, now, 'UTC'));
});

test('week-start dropdown filters TV and Movies, updates labels/counts, and preserves filters without fetching', async () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  const { context, elements, api } = await ui({ storage, now: '2026-12-12T12:00:00Z' });
  const dates = Array.from({ length: 35 }, (_, i) => timezoneUI.addCalendarDays('2026-12-06', i));
  let requests = 0;
  context.fetch = async path => {
    requests++;
    return { ok: true, json: async () => path === '/api/mode' ? { moviesConfigured: true } :
      path === '/api/movies' ? {
        movies: [{ id: 1, title: 'Test movie', genres: ['Drama'] }],
        events: dates.map(date => ({ id: `1:digital:${date}`, movieId: 1, type: 'digital', date }))
      } : {
        episodes: dates.map((date, id) => ({ id, title: `Episode ${date}`, airDateUtc: `${date}T12:00:00Z`,
          series: { title: 'Show', network: 'HBO', genres: ['Drama'] } }))
      } };
  };
  await api.start();
  assert.equal(elements['week-start'].value, 'today');
  assert.match(elements.tabs.innerHTML, /Next 7 Days|Following 7 Days/);
  assert.match(elements.app.innerHTML, /Episode 2026-12-18/);
  assert.doesNotMatch(elements.app.innerHTML, /Episode 2026-12-11|Episode 2026-12-19/);
  api.toggleNet('hbo');
  api.VIEW_STATES.tv.genres.add('drama');
  api.pickDay('2026-12-12');
  api.VIEW_STATES.movies.selDay = '2026-12-12';
  const change = value => elements['week-start'].listeners.change({ target: { value } });
  change('sunday');
  assert.equal(values.get('guidearr.weekStart'), 'sunday');
  assert.equal(api.VIEW_STATES.tv.selDay, null);
  assert.equal(api.VIEW_STATES.movies.selDay, null);
  assert.match(elements.tabs.innerHTML, /This Week/);
  assert.match(elements.tabs.innerHTML, /class="tcnt">7</);
  assert.match(elements.app.innerHTML, /Episode 2026-12-06/);
  assert.match(elements.app.innerHTML, /Episode 2026-12-12/);
  assert.doesNotMatch(elements.app.innerHTML, /Episode 2026-12-13/);
  api.setTab('nextweek');
  assert.match(elements.app.innerHTML, /Episode 2026-12-13/);
  assert.match(elements.app.innerHTML, /Episode 2026-12-19/);
  change('today');
  assert.match(elements.app.innerHTML, /Episode 2026-12-25/);
  assert.doesNotMatch(elements.app.innerHTML, /Episode 2026-12-18/);
  assert.equal(requests, 2);
  await api.setView('movies');
  assert.match(elements.sidebar.innerHTML, /data-day="2026-12-18"/);
  assert.doesNotMatch(elements.sidebar.innerHTML, /data-day="2026-12-06"/);
  change('sunday');
  assert.match(elements.sidebar.innerHTML, /data-day="2026-12-06"/);
  assert.doesNotMatch(elements.sidebar.innerHTML, /data-day="2026-12-13"/);
  assert.match(elements.tabs.innerHTML, /class="tcnt">7</);
  await api.setView('tv');
  assert.ok(api.VIEW_STATES.tv.nets.has('hbo'));
  assert.ok(api.VIEW_STATES.tv.genres.has('drama'));
  assert.equal(requests, 3);
  api.setTab('week');
  for (const [weekday, start] of [
    ['monday', '2026-12-07'], ['tuesday', '2026-12-08'], ['wednesday', '2026-12-09'],
    ['thursday', '2026-12-10'], ['friday', '2026-12-11'], ['saturday', '2026-12-12']
  ]) {
    change(weekday);
    const end = timezoneUI.addCalendarDays(start, 6);
    assert.match(elements.tabs.innerHTML, /This Week/);
    assert.match(elements.tabs.innerHTML, /class="tcnt">7</);
    assert.ok(elements.app.innerHTML.includes(`Episode ${start}`));
    assert.ok(elements.app.innerHTML.includes(`Episode ${end}`));
    assert.ok(!elements.app.innerHTML.includes(`Episode ${timezoneUI.addCalendarDays(end, 1)}`));
    await api.setView('movies');
    assert.ok(elements.sidebar.innerHTML.includes(`data-day="${start}"`));
    assert.ok(elements.sidebar.innerHTML.includes(`data-day="${end}"`));
    assert.ok(!elements.sidebar.innerHTML.includes(`data-day="${timezoneUI.addCalendarDays(end, 1)}"`));
    assert.match(elements.tabs.innerHTML, /class="tcnt">7</);
    await api.setView('tv');
    const reloaded = await ui({ storage });
    assert.equal(reloaded.api.CONFIG.WEEK_START, weekday);
    assert.equal(reloaded.elements['week-start'].value, weekday);
    assert.ok(api.VIEW_STATES.tv.nets.has('hbo'));
    assert.ok(api.VIEW_STATES.tv.genres.has('drama'));
    assert.equal(requests, 3);
  }
  change('sunday');
  const restored = await ui({ storage });
  assert.equal(restored.api.CONFIG.WEEK_START, 'sunday');
  assert.equal(restored.elements['week-start'].value, 'sunday');
  change('invalid');
  assert.equal(api.CONFIG.WEEK_START, 'sunday');
});

test('Monday week starts roll both cached views into the new local week without losing the preference or refetching', async () => {
  const saved = new Map();
  const storage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) };
  // The same instant is Sunday in New York but Monday in UTC.
  const { api, context, elements } = await ui({ storage, now: '2026-12-07T00:30:00Z' });
  context.browserTimeZone = () => 'America/New_York';
  const dates = ['2026-11-30', '2026-12-06', '2026-12-07', '2026-12-13', '2026-12-14'];
  const requests = [];
  context.fetch = async path => {
    requests.push(path);
    return { ok: true, json: async () =>
      path === '/api/mode' ? { moviesConfigured: true } :
      path === '/api/movies' ? {
        movies: [{ id: 1, title: 'Boundary movie', genres: ['Drama'] }],
        events: dates.map(date => ({ id: `1:digital:${date}`, movieId: 1, type: 'digital', date }))
      } : {
        episodes: dates.map((date, id) => ({
          id, title: `Episode ${date}`, airDateUtc: `${date}T17:00:00Z`,
          series: { title: 'Boundary show', network: 'HBO', genres: ['Drama'] }
        }))
      } };
  };
  await api.start();
  elements['week-start'].listeners.change({ target: { value: 'monday' } });
  api.toggleNet('hbo');
  api.VIEW_STATES.tv.genres.add('drama');
  assert.match(elements.app.innerHTML, /Episode 2026-11-30/);
  assert.match(elements.app.innerHTML, /Episode 2026-12-06/);
  assert.doesNotMatch(elements.app.innerHTML, /Episode 2026-12-07/);
  api.pickDay('2026-12-06');
  await api.setView('movies');
  api.VIEW_STATES.movies.genres.add('drama');
  api.pickDay('2026-12-06');
  await api.setView('tv');
  const requestsBefore = [...requests];

  context.browserTimeZone = () => 'UTC';
  api.syncTimeZone();
  assert.equal(api.CONFIG.WEEK_START, 'monday');
  assert.equal(elements['week-start'].value, 'monday');
  assert.equal(saved.get('guidearr.weekStart'), 'monday');
  assert.equal(api.VIEW_STATES.tv.selDay, null);
  assert.equal(api.VIEW_STATES.movies.selDay, null);
  assert.ok(api.VIEW_STATES.tv.nets.has('hbo'));
  assert.ok(api.VIEW_STATES.tv.genres.has('drama'));
  assert.match(elements.app.innerHTML, /Episode 2026-12-07/);
  assert.match(elements.app.innerHTML, /Episode 2026-12-13/);
  assert.doesNotMatch(elements.app.innerHTML, /Episode 2026-12-06|Episode 2026-12-14/);
  assert.match(elements.tabs.innerHTML, /data-tab="week">This Week<span class="tcnt">2</);

  await api.setView('movies');
  assert.match(elements.sidebar.innerHTML, /data-day="2026-12-07"/);
  assert.match(elements.sidebar.innerHTML, /data-day="2026-12-13"/);
  assert.doesNotMatch(elements.sidebar.innerHTML, /data-day="2026-12-06"|data-day="2026-12-14"/);
  assert.ok(api.VIEW_STATES.movies.genres.has('drama'));
  assert.match(elements.tabs.innerHTML, /data-tab="week">This Week<span class="tcnt">2</);
  api.setTab('nextweek');
  assert.match(elements.sidebar.innerHTML, /data-day="2026-12-14"/);
  assert.deepEqual(requests, requestsBefore);
});

test('week-start dropdown offers Today and all seven weekdays', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const select = html.match(/<select id="week-start">([\s\S]*?)<\/select>/)[1];
  assert.deepEqual([...select.matchAll(/<option value="([^"]+)"/g)].map(match => match[1]),
    ['today', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']);
});

test('invalid or unavailable browser storage does not break the week-start control', async () => {
  for (const storage of [
    undefined,
    { getItem: () => 'invalid', setItem() {} },
    { getItem() { throw new Error('Blocked'); }, setItem() { throw new Error('Blocked'); } }
  ]) {
    const { api, elements } = await ui({ storage });
    assert.equal(api.CONFIG.WEEK_START, 'today');
    elements['week-start'].listeners.change({ target: { value: 'sunday' } });
    assert.equal(api.CONFIG.WEEK_START, 'sunday');
    api.CONFIG.DEMO = true;
    await api.load();
    assert.match(elements.tabs.innerHTML, /This Week/);
  }
});

test('UI demo renders, tabs and filters work, and empty periods render safely', async () => {
  const { elements, api } = await ui();
  api.CONFIG.DEMO = true;
  await api.load();
  assert.match(elements.app.innerHTML, /Golden Hour/);
  assert.match(elements.app.innerHTML, /In library/);
  api.setTab('nextweek');
  assert.match(elements.app.innerHTML, /Driftwood/);
  api.toggleNet('hbo');
  assert.ok(!elements.app.innerHTML.includes('Driftwood'));
  api.clearNets();
  assert.match(elements.app.innerHTML, /Driftwood/);
  api.pickDay('1900-01-01');
  assert.match(elements.app.innerHTML, /Nothing matches/);
});

test('UI live data escapes text/attribute injection and exposes no inline script handlers', async () => {
  const { context, elements, api } = await ui();
  const evil = 'Network\'" onmouseover="alert(1)<img src=x onerror=alert(1)>';
  context.fetch = async () => ({
    ok: true, json: async () => ({
      episodes: [{ id: 1, seriesId: 10, seasonNumber: 1, episodeNumber: 1,
        title: '<script>alert(1)</script>', overview: evil, status: 'downloading',
        airDateUtc: new Date().toISOString(), poster: '/posters/10.jpg',
        series: { title: 'Show', network: evil } }],
      updatedAt: new Date().toISOString(), queueAvailable: false, stale: true
    })
  });
  await api.load();
  assert.match(elements.app.innerHTML, /&lt;script&gt;/);
  assert.ok(!elements.app.innerHTML.includes('<script>'));
  assert.ok(!elements.sidebar.innerHTML.includes('onclick='));
  assert.match(elements.sidebar.innerHTML, /&quot;/);
  assert.match(elements.app.innerHTML, /older schedule/);
  api.toggleNet(evil.toLowerCase());
  assert.match(elements.app.innerHTML, /Downloading/);
  context.fetch = async () => ({ ok: true, json: async () => ({ episodes: [], updatedAt: new Date().toISOString() }) });
  await api.load();
  assert.match(elements.app.innerHTML, /No episodes scheduled/);
  context.fetch = async () => { throw new Error('private-host secret'); };
  await api.load();
  assert.match(elements.app.innerHTML, /couldn’t load/);
  assert.ok(!elements.app.innerHTML.includes('private-host'));
});

test('public assets contain no Sonarr connection config or inline event handlers', async () => {
  for (const file of ['index.html', 'app.js', 'theme.js', 'schedule.js', 'networks.js', 'movies.js', 'timezone.js']) {
    const source = await readFile(new URL(`../public/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /SONARR_URL|API_KEY|X-Api-Key|\son(?:click|error|load)=/i);
  }
});
