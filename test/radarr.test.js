import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { readConfig, createApp, createRadarrService, movieReleaseDate } from '../server.js';

const NOW = Date.parse('2026-12-08T12:00:00Z');
const KEY = 'radarr-fixture-only';
const TV_KEY = 'sonarr-fixture-only';
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9]);
const movie = (id, extra = {}) => ({
  id, title: 'Movie ' + id, year: 2026, runtime: 105, genres: ['Drama'],
  overview: 'Full synopsis.', certification: 'PG-13', studio: 'Movie studio',
  inCinemas: '2026-12-07T00:00:00Z', digitalRelease: '2026-12-09T00:00:00Z',
  physicalRelease: '2026-12-12T00:00:00Z', movieFileId: 0, ...extra
});

test('Radarr requests cover complete date-only boundary days for viewers on either side of UTC', async t => {
  const f = await fixture(t);
  await f.service.schedule();
  const request = f.requests.find(request => request.path.endsWith('/calendar'));
  assert.equal(request.query.get('start'), '2026-12-06T00:00:00.000Z');
  assert.equal(request.query.get('end'), '2027-01-07T23:59:59.999Z');
});

test('a Sonarr request failure does not prevent the movie calendar from loading', async t => {
  const f = await fixture(t);
  const origin = await listen(t, await createApp(f.config, {
    schedule: async () => { throw new Error('private Sonarr connection'); }, poster: async () => null
  }, f.service));
  assert.equal((await fetch(origin + '/api/schedule')).status, 503);
  const response = await fetch(origin + '/api/movies');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).movies.length, 1);
});

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  return `http://127.0.0.1:${server.address().port}`;
}

async function fixture(t, overrides = {}) {
  const state = { calendar: [movie(1)], queue: [], fail: false, queueFail: false, redirect: null, image: jpeg, delay: 0, ...overrides };
  const requests = [];
  const origin = await listen(t, http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://mock');
    requests.push({ path: url.pathname, query: url.searchParams, key: req.headers['x-api-key'] });
    if (state.delay) await new Promise(resolve => setTimeout(resolve, state.delay));
    if (state.redirect) { res.writeHead(301, { Location: state.redirect }); return res.end(); }
    if (state.fail) { res.writeHead(500); return res.end(KEY); }
    if (url.pathname === '/radarr/api/v3/calendar') return res.end(JSON.stringify(state.calendar));
    if (url.pathname === '/radarr/api/v3/queue') {
      if (state.queueFail) { res.writeHead(500); return res.end('private-client-error'); }
      const page = Number(url.searchParams.get('page'));
      return res.end(JSON.stringify({ records: state.queue.slice((page - 1) * 200, page * 200),
        totalRecords: state.totalRecords ?? state.queue.length }));
    }
    if (/^\/radarr\/api\/v3\/mediacover\/\d+\/poster-250\.jpg$/.test(url.pathname)) return res.end(state.image);
    res.writeHead(404); res.end();
  }));
  const config = {
    demo: false, baseUrl: 'http://private-sonarr:8989', apiKey: TV_KEY,
    radarr: { baseUrl: origin + '/radarr', apiKey: KEY },
    timeoutMs: 500, cacheMs: 30_000, retryMs: 30_000, maxStaleMs: 900_000,
    posterCacheMs: 60_000, maxPosterBytes: 1024
  };
  let now = NOW;
  const service = createRadarrService(config, () => now);
  return { config, state, requests, service, tick: ms => { now += ms; } };
}

test('Radarr settings are optional, validate base paths, and reject unsafe URLs', async () => {
  const tv = { SONARR_URL: 'http://sonarr:8989', SONARR_API_KEY: TV_KEY };
  assert.equal((await readConfig(tv)).radarr, null);
  assert.equal((await readConfig({ ...tv, RADARR_URL: 'http://radarr:7878' })).radarr, null);
  const config = await readConfig({ ...tv, RADARR_URL: 'https://radarr.example/radarr/', RADARR_API_KEY: KEY });
  assert.equal(config.radarr.baseUrl, 'https://radarr.example/radarr');
  assert.equal(config.radarr.apiKey, KEY);
  for (const url of ['file:///etc/passwd', 'https://user:pass@example.com', 'http://example.com/?apikey=x']) {
    await assert.rejects(readConfig({ ...tv, RADARR_URL: url, RADARR_API_KEY: KEY }));
  }
  await assert.rejects(readConfig({ ...tv, RADARR_URL: 'http://radarr:7878', RADARR_API_KEY: 'bad\nkey' }));
});

test('movie release dates preserve calendar dates rather than timezone-shifting midnight', () => {
  assert.equal(movieReleaseDate('2026-12-08T00:00:00Z'), '2026-12-08');
  assert.equal(movieReleaseDate('2026-12-08T00:00:00+14:00'), '2026-12-08');
  assert.equal(movieReleaseDate('2026-12-08'), '2026-12-08');
  for (const value of ['2026-02-30', '2026-13-01', 'not-a-date', '0001-01-01', null]) {
    assert.equal(movieReleaseDate(value), null);
  }
});

test('movie calendar publishes distinct release events and only safe movie metadata', async t => {
  const f = await fixture(t, { calendar: [
    movie(1, { movieFileId: 7, path: '/private/library', rootFolderPath: '/private', movieFile: { path: '/private/file.mkv' },
      remotePoster: 'http://private-image' }),
    movie(2, { movieFileId: 0, hasFile: true }),
    movie(3, { inCinemas: null, digitalRelease: null, physicalRelease: null }),
    movie(4, { inCinemas: '2025-01-01', digitalRelease: '2025-02-01', physicalRelease: null }),
    movie(1)
  ] });
  f.state.calendar[0].overview = `${KEY} ${TV_KEY} ${f.config.baseUrl} ${f.config.radarr.baseUrl}`;
  const data = await f.service.schedule();
  assert.equal(data.movies.length, 2);
  assert.equal(data.events.length, 6);
  assert.equal(new Set(data.events.map(e => e.id)).size, 6);
  assert.deepEqual(data.movies.map(m => m.status), ['available', 'available']);
  assert.equal(data.movies[0].poster, '/movie-posters/1.jpg');
  assert.equal(data.events[0].date, '2026-12-07');
  assert.equal(data.movies[0].runtime, 105);
  assert.deepEqual(data.movies[0].genres, ['Drama']);
  const serialized = JSON.stringify(data);
  for (const value of [KEY, TV_KEY, '127.0.0.1', 'private-sonarr', '/private', 'private-image', 'rootFolderPath', 'movieFile']) {
    assert.ok(!serialized.includes(value));
  }
  assert.ok(f.requests.every(req => req.key === KEY && !req.query.has('apikey')));
});

test('Radarr queue pagination distinguishes queued, downloading, importing and attention', async t => {
  const queue = Array.from({ length: 201 }, (_, i) => ({ movieId: i + 1, status: 'downloading' }));
  queue[0].status = 'queued';
  queue[1].trackedDownloadState = 'importPending';
  queue[2].trackedDownloadState = 'importBlocked';
  const f = await fixture(t, { queue, calendar: [movie(1), movie(2), movie(3), movie(201)] });
  const data = await f.service.schedule();
  assert.deepEqual(data.movies.map(m => m.status), ['queued', 'importing', 'attention', 'downloading']);
  assert.equal(f.requests.filter(req => req.path.endsWith('/queue')).length, 2);
});

test('cinema alone never implies a movie is downloadable; queue failure remains unknown', async t => {
  const f = await fixture(t, { calendar: [
    movie(1), movie(2, { digitalRelease: '2026-12-07' }), movie(3, { digitalRelease: null, physicalRelease: null })
  ] });
  assert.deepEqual((await f.service.schedule()).movies.map(m => m.status), ['waiting', 'missing', 'waiting']);
  f.tick(31_000); f.state.queueFail = true;
  const degraded = await f.service.schedule();
  assert.equal(degraded.queueAvailable, false);
  assert.ok(degraded.movies.every(m => m.status === 'unknown'));
});

test('Radarr cache coalesces requests, backs off, and expires stale data', async t => {
  const f = await fixture(t, { delay: 5 });
  await Promise.all(Array.from({ length: 10 }, () => f.service.schedule()));
  assert.equal(f.requests.length, 2);
  f.tick(31_000); f.state.fail = true;
  assert.equal((await f.service.schedule()).stale, true);
  const count = f.requests.length;
  await f.service.schedule();
  assert.equal(f.requests.length, count);
  f.tick(901_000);
  await assert.rejects(f.service.schedule());
});

test('Radarr redirects/timeouts are rejected without disclosing upstream details', async t => {
  let reached = 0;
  const sink = await listen(t, http.createServer((req, res) => { reached++; res.end(); }));
  const redirected = await fixture(t, { redirect: sink });
  await assert.rejects(redirected.service.schedule());
  assert.equal(reached, 0);
  const slow = await fixture(t, { delay: 100 });
  await assert.rejects(createRadarrService({ ...slow.config, timeoutMs: 10 }).schedule());
});

test('movie poster allowlist and HTTP routes cannot cross into TV or generic proxy routes', async t => {
  const f = await fixture(t);
  const tv = { schedule: async () => ({ episodes: [], queueAvailable: true }), poster: async () => null };
  const origin = await listen(t, await createApp(f.config, tv, f.service));
  assert.equal((await fetch(origin + '/movie-posters/1.jpg')).status, 404);
  assert.equal(f.requests.length, 0);
  assert.equal((await fetch(origin + '/api/movies')).status, 200);
  const image = await fetch(origin + '/movie-posters/1.jpg');
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/jpeg');
  assert.equal((await fetch(origin + '/posters/1.jpg')).status, 404);
  for (const path of ['/movie-posters/999.jpg', '/movie-posters/0.jpg', '/movie-posters/1.jpg?url=http://private',
    '/api/movies?url=http://private', '/api/v3/movie']) {
    assert.equal((await fetch(origin + path)).status, 404);
  }
  assert.equal((await fetch(origin + '/api/movies', { method: 'POST' })).status, 405);
  f.state.fail = true; f.tick(901_000);
  const response = await fetch(origin + '/api/movies');
  assert.equal(response.status, 503);
  assert.ok(!(await response.text()).includes(KEY));
  assert.equal((await fetch(origin + '/api/schedule')).status, 200);
});

test('unconfigured Radarr exposes a setup code while TV remains usable', async t => {
  const config = await readConfig({ SONARR_URL: 'http://sonarr:8989', SONARR_API_KEY: TV_KEY });
  const origin = await listen(t, await createApp(config, { schedule: async () => ({ episodes: [] }), poster: async () => null }));
  assert.deepEqual(await (await fetch(origin + '/api/mode')).json(), { demo: false, moviesConfigured: false });
  const response = await fetch(origin + '/api/movies');
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'RADARR_NOT_CONFIGURED');
  assert.equal((await fetch(origin + '/api/schedule')).status, 200);
});
