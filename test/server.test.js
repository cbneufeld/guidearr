import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createApp, createSonarrService, readConfig, queueStatus, publicBuildInfo } from '../server.js';

const NOW = Date.parse('2026-12-08T12:00:00Z');
const KEY = 'fixture-key-not-a-real-credential';
const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0xff, 0xd9]);
const episode = (id, extra = {}) => ({
  id, seriesId: 10, seasonNumber: 1, episodeNumber: id, title: `Episode ${id}`,
  overview: 'An episode.', airDateUtc: new Date(NOW + 3600000).toISOString(),
  hasFile: false, series: { title: 'Show', network: 'Network', path: '/private/media' },
  ...extra
});

test('public build information validates dates and never returns arbitrary metadata', () => {
  assert.deepEqual(publicBuildInfo('0.2.1-alpha.42', '2026-12-12'),
    { version: '0.2.1-alpha.42', buildDate: '2026-12-12' });
  assert.deepEqual(publicBuildInfo('0.2.1-alpha', undefined),
    { version: '0.2.1-alpha', buildDate: null });
  for (const date of ['2026-02-30', '2026-12-12T00:00:00Z', '<script>', 'private-host']) {
    assert.equal(publicBuildInfo('0.2.1-alpha', date).buildDate, null);
  }
  for (const version of [undefined, '<script>', 'private-host', '0.2.1-alpha\n', 'x'.repeat(129)]) {
    assert.equal(publicBuildInfo(version, '2026-12-12').version, 'development');
  }
});

test('build info endpoint is read-only, independent of upstreams, and exposes only public fields', async t => {
  const f = await fixture(t);
  const origin = await listen(t, await createApp(f.config, f.service));
  const response = await fetch(origin + '/api/info');
  assert.equal(response.status, 200);
  const info = await response.json();
  assert.deepEqual(Object.keys(info).sort(), ['buildDate', 'version']);
  assert.match(info.version, /^\d+\.\d+\.\d+/);
  assert.ok(info.buildDate === null || /^\d{4}-\d{2}-\d{2}$/.test(info.buildDate));
  assert.equal(f.requests.length, 0);
  const head = await fetch(origin + '/api/info', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal((await fetch(origin + '/api/info', { method: 'POST' })).status, 405);
  assert.equal((await fetch(origin + '/api/info?private=true')).status, 404);
  assert.equal((await fetch(origin + '/build-info.json')).status, 404);
  const theme = await fetch(origin + '/theme.js');
  assert.equal(theme.status, 200);
  assert.match(theme.headers.get('content-type'), /javascript/);
  assert.equal(f.requests.length, 0);
});

test('branding icons are served as local binary assets without upstream requests', async t => {
  const f = await fixture(t);
  const origin = await listen(t, await createApp(f.config, f.service));
  for (const path of ['/favicon.ico', '/guidearr.ico', '/guidearr.png',
    ...[16, 32, 64, 128, 180].map(size => `/guidearr-${size}.png`)]) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get('content-type'), path.endsWith('.png') ? 'image/png' : 'image/x-icon');
    assert.ok((await response.arrayBuffer()).byteLength > 100);
  }
  assert.equal(f.requests.length, 0);
  assert.equal((await fetch(origin + '/guidearr.jpeg')).status, 404);
  assert.equal((await fetch(origin + '/guidearr-64.png?url=http://private')).status, 404);
});

test('Sonarr requests retain enough history for a full Sunday-start week', async t => {
  const f = await fixture(t, { calendar: [
    episode(1, { airDateUtc: '2026-12-02T00:00:00Z' }),
    episode(2, { airDateUtc: '2026-11-29T12:00:00Z' })
  ] });
  const data = await f.service.schedule();
  const request = f.requests.find(request => request.path.endsWith('/calendar'));
  assert.equal(request.query.get('start'), '2026-11-30T12:00:00.000Z');
  assert.equal(request.query.get('end'), '2027-01-07T12:00:00.000Z');
  assert.deepEqual(data.episodes.map(ep => ep.id), [1]);
});

test('episode details include only validated public metadata', async t => {
  const f = await fixture(t, { calendar: [
    episode(1, { runtime: 51, absoluteEpisodeNumber: 12, series: {
      title: 'Show', runtime: 45, overview: 'About the show.', year: 2026,
      genres: ['Drama', 'Mystery'], certification: 'TV-14', status: 'continuing',
      path: '/private/library', remotePoster: 'http://private-host/poster', apiKey: KEY
    } }),
    episode(2, { runtime: -1, absoluteEpisodeNumber: -10, series: {
      runtime: 44, year: -1, genres: 'invalid', status: 'internal-state'
    } })
  ] });
  const { episodes } = await f.service.schedule();
  assert.equal(episodes[0].runtime, 51);
  assert.equal(episodes[0].absoluteEpisodeNumber, 12);
  assert.deepEqual(episodes[0].series.genres, ['Drama', 'Mystery']);
  assert.equal(episodes[0].series.overview, 'About the show.');
  assert.equal(episodes[0].series.year, 2026);
  assert.equal(episodes[0].series.certification, 'TV-14');
  assert.equal(episodes[1].runtime, 44);
  assert.equal(episodes[1].absoluteEpisodeNumber, null);
  assert.equal(episodes[1].series.year, null);
  assert.deepEqual(episodes[1].series.genres, []);
  assert.equal(episodes[1].series.status, '');
  assert.doesNotMatch(JSON.stringify(episodes), /private-host|private\/library|apiKey/);
});

test('single-file environment settings need no mounted API-key file', async () => {
  const config = await readConfig({
    SONARR_URL: 'http://sonarr:8989/sonarr/',
    SONARR_API_KEY: KEY,
    DEMO: 'false'
  });
  assert.equal(config.baseUrl, 'http://sonarr:8989/sonarr');
  assert.equal(config.apiKey, KEY);
  assert.equal(config.demo, false);
  assert.equal(config.port, 3030);
  assert.equal((await readConfig({ DEMO: 'true', PORT: '4040' })).port, 4040);
});

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  return `http://127.0.0.1:${server.address().port}`;
}

async function fixture(t, overrides = {}) {
  const requests = [];
  const state = {
    calendar: [episode(1)], queue: [], fail: false, queueFail: false,
    redirect: false, poster: jpg, delay: 0, ...overrides
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://mock');
    requests.push({ path: url.pathname, query: url.searchParams, key: req.headers['x-api-key'], method: req.method });
    if (state.delay) await new Promise(resolve => setTimeout(resolve, state.delay));
    if (state.redirect) { res.writeHead(302, { Location: state.redirect }); return res.end(); }
    if (state.fail) { res.writeHead(500, { 'X-Private-Host': 'private-host' }); return res.end(KEY); }
    if (url.pathname === '/sonarr/api/v3/calendar') return res.end(JSON.stringify(state.calendar));
    if (url.pathname === '/sonarr/api/v3/queue') {
      if (state.queueFail) { res.writeHead(500); return res.end('private download-client error'); }
      const page = Number(url.searchParams.get('page'));
      return res.end(JSON.stringify({
        records: state.queue.slice((page - 1) * 200, page * 200),
        totalRecords: state.totalRecords ?? state.queue.length
      }));
    }
    if (/^\/sonarr\/api\/v3\/mediacover\/\d+\/poster-250\.jpg$/.test(url.pathname)) return res.end(state.poster);
    res.writeHead(404); res.end();
  });
  const origin = await listen(t, server);
  const config = {
    demo: false, baseUrl: origin + '/sonarr', apiKey: KEY,
    timeoutMs: 500, cacheMs: 30_000, retryMs: 30_000, maxStaleMs: 900_000,
    posterCacheMs: 60_000, maxPosterBytes: 1024
  };
  let now = NOW;
  const service = createSonarrService(config, () => now);
  return { config, service, state, requests, tick: ms => { now += ms; } };
}

test('configuration fails closed and accepts explicit credential-free demo', async () => {
  await assert.rejects(readConfig({}));
  await assert.rejects(readConfig({ SONARR_URL: 'file:///private', SONARR_API_KEY: KEY }));
  await assert.rejects(readConfig({ SONARR_URL: 'https://user:pass@example.com', SONARR_API_KEY: KEY }));
  await assert.rejects(readConfig({ SONARR_URL: 'https://example.com/?apikey=x', SONARR_API_KEY: KEY }));
  await assert.rejects(readConfig({ SONARR_URL: 'https://example.com', SONARR_API_KEY: 'bad\nkey' }));
  await assert.rejects(readConfig({ DEMO: 'yes' }));
  assert.equal((await readConfig({ DEMO: 'true' })).demo, true);
});

test('queue mapping distinguishes downloading, paused/queued, import and error', () => {
  for (const [input, expected] of [
    [{ status: 'downloading' }, 'downloading'],
    [{ status: 'paused' }, 'queued'],
    [{ status: 'queued' }, 'queued'],
    [{ status: 'completed' }, 'importing'],
    [{ trackedDownloadState: 'importPending' }, 'importing'],
    [{ status: 'downloading', trackedDownloadState: 'importBlocked' }, 'attention'],
    [{ trackedDownloadStatus: 'warning' }, 'attention'],
    [{ status: 'unexpected' }, 'unknown']
  ]) assert.equal(queueStatus(input), expected);
});

test('schedule publishes only allowed fields and minimal statuses', async t => {
  const f = await fixture(t, {
    calendar: [
      episode(1, { hasFile: true, episodeFile: { path: '/private/file.mkv' } }),
      episode(2), episode(3), episode(4), episode(5),
      episode(6, { airDateUtc: new Date(NOW - 1000).toISOString() }), episode(7)
    ],
    queue: [
      { episodeId: 2, status: 'downloading', downloadClient: 'secret-client', title: 'secret-release', outputPath: '/private/downloads' },
      { episodeId: 3, status: 'queued' },
      { episodeId: 4, trackedDownloadState: 'importPending' },
      { episodeId: 5, trackedDownloadStatus: 'error' }
    ]
  });
  f.state.calendar[0].overview = f.config.baseUrl + ' ' + KEY;
  const data = await f.service.schedule();
  assert.deepEqual(data.episodes.map(ep => ep.status),
    ['available', 'downloading', 'queued', 'importing', 'attention', 'missing', 'waiting']);
  assert.equal(data.episodes[0].poster, '/posters/10.jpg');
  assert.deepEqual(Object.keys(data.episodes[0].series).sort(),
    ['certification', 'genres', 'network', 'overview', 'status', 'title', 'year']);
  const serialized = JSON.stringify(data);
  for (const hidden of [KEY, f.config.baseUrl, '127.0.0.1', '/private', 'secret-client', 'secret-release', 'episodeFile']) {
    assert.ok(!serialized.includes(hidden), `Must not publish ${hidden}`);
  }
  assert.ok(f.requests.every(r => r.key === KEY && r.method === 'GET' && !r.query.has('apikey')));
});

test('queue pagination includes records after page one', async t => {
  const queue = Array.from({ length: 201 }, (_, index) => ({ episodeId: index + 1, status: 'downloading' }));
  const f = await fixture(t, { queue, calendar: [episode(201)] });
  const data = await f.service.schedule();
  assert.equal(data.episodes[0].status, 'downloading');
  assert.equal(f.requests.filter(r => r.path.endsWith('/queue')).length, 2);
});

test('queue failure and incomplete pagination never imply not grabbed', async t => {
  for (const overrides of [{ queueFail: true }, { totalRecords: 1 }, { queue: [null] }]) {
    const f = await fixture(t, {
      ...overrides, calendar: [episode(1), episode(2, { hasFile: true })]
    });
    const data = await f.service.schedule();
    assert.equal(data.queueAvailable, false);
    assert.deepEqual(data.episodes.map(ep => ep.status), ['unknown', 'available']);
  }
});

test('schedule cache coalesces concurrent refreshes, backs off and expires stale data', async t => {
  const f = await fixture(t, { delay: 5 });
  await Promise.all(Array.from({ length: 20 }, () => f.service.schedule()));
  assert.equal(f.requests.length, 2);
  f.tick(31_000);
  f.state.fail = true;
  assert.equal((await f.service.schedule()).stale, true);
  const count = f.requests.length;
  await f.service.schedule();
  assert.equal(f.requests.length, count);
  f.tick(901_000);
  await assert.rejects(f.service.schedule(), /Schedule unavailable/);
});

test('cold-cache failures back off and upstream deadlines abort slow requests', async t => {
  const f = await fixture(t, { delay: 100 });
  const service = createSonarrService({ ...f.config, timeoutMs: 20 });
  await assert.rejects(service.schedule());
  const count = f.requests.length;
  await assert.rejects(service.schedule());
  assert.equal(f.requests.length, count);
});

test('redirects are rejected without forwarding credentials to another host', async t => {
  let redirectedRequests = 0;
  const sink = await listen(t, http.createServer((req, res) => {
    redirectedRequests++; res.end('must not be reached');
  }));
  const f = await fixture(t, { redirect: sink + '/stolen' });
  await assert.rejects(f.service.schedule());
  assert.equal(redirectedRequests, 0);
});

test('poster requests are allowlisted, cached, coalesced, limited and validated', async t => {
  const f = await fixture(t);
  assert.equal(await f.service.poster(999), null);
  assert.equal(f.requests.length, 0);
  await f.service.schedule();
  assert.equal(await f.service.poster(999), null);
  const images = await Promise.all(Array.from({ length: 10 }, () => f.service.poster(10)));
  assert.ok(images.every(image => image.equals(jpg)));
  assert.equal(f.requests.filter(r => r.path.includes('/mediacover/')).length, 1);
  f.tick(61_000);
  f.state.poster = Buffer.from('<svg onload="alert(1)"/>');
  assert.equal(await f.service.poster(10), null);
  const count = f.requests.length;
  assert.equal(await f.service.poster(10), null);
  assert.equal(f.requests.length, count);
  f.tick(31_000);
  f.state.poster = Buffer.alloc(1025);
  assert.equal(await f.service.poster(10), null);
});

test('normal concurrent poster loads queue behind the four-request upstream limit', async t => {
  const f = await fixture(t, {
    delay: 5, calendar: Array.from({ length: 12 }, (_, i) => episode(i + 1, { seriesId: i + 1 }))
  });
  await f.service.schedule();
  const images = await Promise.all(Array.from({ length: 12 }, (_, i) => f.service.poster(i + 1)));
  assert.ok(images.every(image => image?.equals(jpg)));
});

test('HTTP surface refuses writes, unknown/query routes, private files and raw proxy paths', async t => {
  const f = await fixture(t);
  const origin = await listen(t, await createApp(f.config, f.service));
  for (const path of ['/.env', '/server.js', '/guidearr.html.bak', '/api/v3/series', '/api/schedule?url=http://private',
    '/posters/0.jpg', '/posters/10.jpg?url=http://private', '/secrets/sonarr_api_key', '/%2e%2e/server.js']) {
    assert.equal((await fetch(origin + path)).status, 404, path);
  }
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
    assert.equal((await fetch(origin + '/api/schedule', { method })).status, 405);
  }
  assert.equal(f.requests.length, 0);
  const page = await fetch(origin + '/');
  assert.equal(page.status, 200);
  assert.ok(!page.headers.get('content-security-policy').includes('unsafe-inline'));
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(page.headers.get('access-control-allow-origin'), null);
  assert.ok(!(await page.text()).includes('SONARR_URL'));
  const result = await fetch(origin + '/api/schedule');
  assert.equal(result.status, 200);
  assert.ok(!(await result.text()).includes(KEY));
  assert.equal((await fetch(origin + '/posters/10.jpg')).headers.get('content-type'), 'image/jpeg');
  assert.equal((await fetch(origin + '/', { method: 'HEAD' })).status, 200);
});

test('HTTP failures do not expose upstream body, headers or address', async t => {
  const f = await fixture(t, { fail: true });
  const origin = await listen(t, await createApp(f.config, f.service));
  const response = await fetch(origin + '/api/schedule');
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('x-private-host'), null);
  const body = await response.text();
  assert.ok(!body.includes(KEY) && !body.includes(f.config.baseUrl));
});

test('demo mode never invokes Sonarr or publishes a live schedule', async t => {
  const config = await readConfig({ DEMO: 'true' });
  const origin = await listen(t, await createApp(config, {
    schedule() { throw new Error('Demo must not call this'); },
    poster() { throw new Error('Demo must not call this'); }
  }));
  assert.deepEqual(await (await fetch(origin + '/api/mode')).json(), { demo: true, moviesConfigured: true });
  assert.equal((await fetch(origin + '/api/schedule')).status, 404);
  assert.equal((await fetch(origin + '/')).status, 200);
});
