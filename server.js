import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const DAY = 86_400_000;
const validId = n => Number.isSafeInteger(n) && n > 0;
const MAX_EPISODES = 10_000;

export async function readConfig(env = process.env) {
  const demo = env.DEMO === 'true';
  if (env.DEMO && !['true', 'false'].includes(env.DEMO)) throw new Error('Invalid DEMO setting.');
  let baseUrl;
  try {
    baseUrl = new URL(env.SONARR_URL);
    if (!['http:', 'https:'].includes(baseUrl.protocol) || baseUrl.username || baseUrl.password ||
        baseUrl.search || baseUrl.hash) throw new Error();
  } catch {
    if (!demo) throw new Error('Set SONARR_URL to an HTTP(S) base URL without credentials or query parameters.');
  }
  const apiKey = env.SONARR_API_KEY_FILE
    ? (await readFile(env.SONARR_API_KEY_FILE, 'utf8')).trim()
    : (env.SONARR_API_KEY || '').trim();
  if (!demo && (!apiKey || /[\r\n]/.test(apiKey))) throw new Error('Set a valid server-side Sonarr API key.');
  let radarr = null;
  if (env.RADARR_URL && env.RADARR_API_KEY) {
    try {
      const url = new URL(env.RADARR_URL);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
          url.search || url.hash || /[\r\n]/.test(env.RADARR_API_KEY)) throw new Error();
      radarr = { baseUrl: url.href.replace(/\/$/, ''), apiKey: env.RADARR_API_KEY.trim() };
      if (!radarr.apiKey) throw new Error();
    } catch {
      throw new Error('Set a valid server-side Radarr URL and API key.');
    }
  }
  const port = Number(env.PORT || 3030);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT setting.');
  return {
    demo, baseUrl: baseUrl?.href.replace(/\/$/, ''), apiKey, radarr,
    host: env.HOST || '127.0.0.1', port,
    timeoutMs: 8000, cacheMs: 30_000, retryMs: 30_000, maxStaleMs: 15 * 60_000,
    posterCacheMs: 6 * 60 * 60_000, maxPosterBytes: 2 * 1024 * 1024
  };
}

export function publicBuildInfo(version, buildDate) {
  return {
    version: typeof version === 'string' && version.length <= 128 && version.trim() === version &&
      /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version) ? version : 'development',
    buildDate: typeof buildDate === 'string' && movieReleaseDate(buildDate) === buildDate ? buildDate : null
  };
}

export function queueStatus(q) {
  const state = String(q.trackedDownloadState || '').toLowerCase();
  const status = String(q.status || '').toLowerCase();
  const health = String(q.trackedDownloadStatus || '').toLowerCase();
  if (['warning', 'error'].includes(health) || ['importblocked', 'failedpending', 'failed'].includes(state) ||
      ['failed', 'warning'].includes(status)) return 'attention';
  if (['importpending', 'importing'].includes(state) || status === 'completed') return 'importing';
  if (status === 'downloading') return 'downloading';
  if (['queued', 'paused', 'delay', 'pending'].includes(status)) return 'queued';
  return 'unknown';
}

// Reject upstream redirects and limit decoded response size, including chunked responses.
async function limitedFetch(url, config, limit, accept, deadline) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { 'X-Api-Key': config.apiKey, Accept: accept },
      redirect: 'error', signal: deadline ? AbortSignal.any([controller.signal, deadline]) : controller.signal
    });
    if (!res.ok || Number(res.headers.get('content-length')) > limit) {
      await res.body?.cancel();
      throw new Error('Upstream unavailable');
    }
    const parts = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > limit) throw new Error('Upstream response too large');
      parts.push(chunk);
    }
    return Buffer.concat(parts);
  } finally {
    clearTimeout(timer);
  }
}

export function movieReleaseDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value)) return null;
  const day = value.slice(0, 10);
  const parsed = new Date(day + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day &&
    parsed.getUTCFullYear() >= 1900 && parsed.getUTCFullYear() <= 2200 ? day : null;
}

export function createSonarrService(config, clock = Date.now) {
  return createMediaService(config, clock, false);
}

export function createRadarrService(config, clock = Date.now) {
  if (!config.radarr) return null;
  return createMediaService({
    ...config, ...config.radarr,
    redactions: [config.baseUrl, config.apiKey, config.radarr.baseUrl, config.radarr.apiKey]
  }, clock, true);
}

function createMediaService(config, clock, movies) {
  let cached;
  let flight;
  let nextAttempt = 0;
  const posters = new Map();
  let posterBytes = 0;
  let activePosters = 0;
  const posterWaiters = [];
  const posterFlights = new Map();
  const posterRetries = new Map();
  const hidden = [config.apiKey, config.baseUrl, config.radarr?.baseUrl, config.radarr?.apiKey, ...(config.redactions || [])];
  for (const value of [...hidden]) {
    if (!value || !/^https?:\/\//i.test(value)) continue;
    const url = new URL(value);
    hidden.push(url.origin, url.host, url.hostname);
  }
  const text = (value, max) => {
    let result = typeof value === 'string' ? value.slice(0, max) : '';
    for (const secret of hidden.filter(Boolean).sort((a, b) => b.length - a.length)) {
      result = result.split(secret).join('[redacted]');
    }
    return result.replace(/https?:\/\/[^\s<>"]+/gi, '[link removed]');
  };
  const json = async (path, deadline, limit = 12 * 1024 * 1024) => JSON.parse((await limitedFetch(
    config.baseUrl + path, config, limit, 'application/json', deadline
  )).toString('utf8'));

  async function getQueue(deadline) {
    const records = [];
    let expected;
    for (let page = 1; page <= 50; page++) {
      const options = movies ? 'includeMovie=false' : 'includeUnknownSeriesItems=false&includeEpisode=true';
      const data = await json(`/api/v3/queue?page=${page}&pageSize=200&sortKey=id&sortDirection=ascending&${options}`, deadline, 2 * 1024 * 1024);
      if (!Array.isArray(data.records) || !Number.isSafeInteger(data.totalRecords) ||
          data.totalRecords < 0 || data.totalRecords > 10_000 || data.records.length > 200) throw new Error();
      if (expected !== undefined && expected !== data.totalRecords) throw new Error();
      expected = data.totalRecords;
      // Discard release names, client configuration and paths immediately.
      records.push(...data.records.map(q => ({
        ids: movies ? [q.movieId, q.movie?.id].filter(validId) : [...new Set([q.episodeId, q.episode?.id,
          ...(Array.isArray(q.episodes) ? q.episodes.slice(0, 1000).map(e => e?.id) : [])].filter(validId))],
        status: queueStatus(q)
      })));
      if (records.length === expected) return records;
      if (!data.records.length || records.length > expected) throw new Error();
    }
    throw new Error('Queue incomplete');
  }

  async function refresh() {
    const now = clock();
    const deadline = AbortSignal.timeout(config.timeoutMs);
    // Cover a full Sunday-start week in all browser timezones; the UI applies local-day boundaries.
    const startDate = new Date(now - 8 * DAY);
    const endDate = new Date(now + 30 * DAY);
    if (movies) {
      startDate.setUTCHours(0, 0, 0, 0);
      endDate.setUTCHours(23, 59, 59, 999);
    }
    const start = startDate.toISOString();
    const end = endDate.toISOString();
    const [calendar, queue] = await Promise.all([
      json(`/api/v3/calendar?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&${movies ? 'unmonitored=true' : 'includeSeries=true&includeEpisodeFile=false&includeEpisodeImages=false'}`, deadline),
      getQueue(deadline).catch(() => null)
    ]);
    if (!Array.isArray(calendar) || calendar.length > MAX_EPISODES) throw new Error('Invalid calendar');
    const statuses = new Map();
    const priority = { unknown: 0, queued: 1, downloading: 2, importing: 3, attention: 4 };
    for (const record of queue || []) {
      const status = record.status;
      for (const id of record.ids) {
        if (!statuses.has(id) || priority[status] > priority[statuses.get(id)]) statuses.set(id, status);
      }
    }
    const episodes = [];
    const seriesIds = new Set();
    const movieList = [];
    const events = [];
    const seenMovies = new Set();
    const today = new Date(now).toISOString().slice(0, 10);
    for (const ep of calendar) {
      if (movies) {
        if (!ep || !validId(ep.id) || seenMovies.has(ep.id)) continue;
        seenMovies.add(ep.id);
        const releases = {
          cinema: movieReleaseDate(ep.inCinemas), digital: movieReleaseDate(ep.digitalRelease),
          physical: movieReleaseDate(ep.physicalRelease)
        };
        const upcoming = Object.entries(releases).filter(([, date]) =>
          date && date >= start.slice(0, 10) && date <= end.slice(0, 10));
        if (!upcoming.length) continue;
        seriesIds.add(ep.id);
        const homeReleased = [releases.digital, releases.physical].some(date => date && date <= today);
        movieList.push({
          id: ep.id, title: text(ep.title, 500), overview: text(ep.overview, 12000),
          year: Number.isInteger(ep.year) && ep.year >= 1900 && ep.year <= 2200 ? ep.year : null,
          runtime: Number.isFinite(ep.runtime) && ep.runtime > 0 && ep.runtime <= 1440 ? ep.runtime : null,
          genres: Array.isArray(ep.genres) ? ep.genres.slice(0, 12).map(g => text(g, 80)).filter(Boolean) : [],
          certification: text(ep.certification, 40), studio: text(ep.studio, 200), releases,
          status: validId(ep.movieFileId) || ep.hasFile === true ? 'available' : statuses.get(ep.id) ||
            (queue === null ? 'unknown' : homeReleased ? 'missing' : 'waiting'),
          poster: `/movie-posters/${ep.id}.jpg`
        });
        for (const [type, date] of upcoming) {
          events.push({ id: `${ep.id}:${type}:${date}`, movieId: ep.id, type, date });
        }
        continue;
      }
      if (!ep || !validId(ep.id) || !validId(ep.seriesId) ||
          !Number.isInteger(ep.seasonNumber) || ep.seasonNumber < 0 ||
          !Number.isInteger(ep.episodeNumber) || ep.episodeNumber < 0) continue;
      const air = Date.parse(ep.airDateUtc);
      if (!Number.isFinite(air) || air < Date.parse(start) || air > Date.parse(end)) continue;
      const series = ep.series || {};
      seriesIds.add(ep.seriesId);
      episodes.push({
        id: ep.id, seriesId: ep.seriesId,
        seasonNumber: ep.seasonNumber, episodeNumber: ep.episodeNumber,
        title: text(ep.title, 500), overview: text(ep.overview, 12000),
        runtime: Number.isFinite(ep.runtime) && ep.runtime > 0 && ep.runtime <= 1440 ? ep.runtime :
          Number.isFinite(series.runtime) && series.runtime > 0 && series.runtime <= 1440 ? series.runtime : null,
        absoluteEpisodeNumber: Number.isSafeInteger(ep.absoluteEpisodeNumber) && ep.absoluteEpisodeNumber > 0
          ? ep.absoluteEpisodeNumber : null,
        airDateUtc: new Date(air).toISOString(),
        finaleType: ['series', 'season', 'midseason'].includes(ep.finaleType) ? ep.finaleType : null,
        status: ep.hasFile === true ? 'available' : statuses.get(ep.id) ||
          (queue === null ? 'unknown' : air > now ? 'waiting' : 'missing'),
        series: {
          title: text(series.title, 500), network: text(series.network, 200),
          overview: text(series.overview, 12000),
          year: Number.isInteger(series.year) && series.year >= 1900 && series.year <= 2200 ? series.year : null,
          genres: Array.isArray(series.genres) ? series.genres.slice(0, 12).map(g => text(g, 80)).filter(Boolean) : [],
          certification: text(series.certification, 40),
          status: ['continuing', 'ended', 'upcoming'].includes(series.status) ? series.status : ''
        },
        poster: `/posters/${ep.seriesId}.jpg`
      });
    }
    cached = {
      at: now, seriesIds,
      data: { ...(movies ? { movies: movieList, events } : { episodes }),
        updatedAt: new Date(now).toISOString(), queueAvailable: queue !== null, stale: false }
    };
    // Remove artwork no longer in the published window.
    for (const [id, entry] of posters) {
      if (!seriesIds.has(id)) { posters.delete(id); posterBytes -= entry.bytes.length; }
    }
    return cached.data;
  }

  async function schedule() {
    const now = clock();
    if (cached && now - cached.at < config.cacheMs) return cached.data;
    if (now >= nextAttempt && !flight) {
      flight = refresh().catch(() => {
        nextAttempt = clock() + config.retryMs;
      }).finally(() => { flight = null; });
    }
    if (flight) await flight;
    if (!cached || clock() - cached.at > config.maxStaleMs) throw new Error('Schedule unavailable');
    return { ...cached.data, stale: clock() - cached.at >= config.cacheMs };
  }

  async function poster(id) {
    // Never refresh Sonarr's calendar as a side effect of an invalid poster request.
    if (!cached || clock() - cached.at > config.maxStaleMs || !cached.seriesIds.has(id)) return null;
    const existing = posters.get(id);
    if (existing && clock() - existing.at < config.posterCacheMs) return existing.bytes;
    if (posterFlights.has(id)) return posterFlights.get(id);
    if (clock() < (posterRetries.get(id) || 0) || posterFlights.size >= 32) return null;
    const request = (async () => {
      if (activePosters >= 4) await new Promise(resolve => posterWaiters.push(resolve));
      else activePosters++;
      try {
        const bytes = await limitedFetch(`${config.baseUrl}/api/v3/mediacover/${id}/poster-250.jpg`,
          config, config.maxPosterBytes, 'image/jpeg');
        // Only accept JPEG bytes; never serve upstream HTML or SVG as trusted content.
        if (bytes.length < 3 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new Error();
        if (posters.has(id)) { posterBytes -= posters.get(id).bytes.length; posters.delete(id); }
        while (posters.size && (posters.size >= 100 || posterBytes + bytes.length > 32 * 1024 * 1024)) {
          const first = posters.keys().next().value;
          posterBytes -= posters.get(first).bytes.length;
          posters.delete(first);
        }
        posters.set(id, { at: clock(), bytes });
        posterBytes += bytes.length;
        posterRetries.delete(id);
        return bytes;
      } catch {
        if (posterRetries.size >= MAX_EPISODES) posterRetries.clear();
        posterRetries.set(id, clock() + config.retryMs);
        return null;
      } finally {
        const next = posterWaiters.shift();
        if (next) next();
        else activePosters--;
        posterFlights.delete(id);
      }
    })();
    posterFlights.set(id, request);
    return request;
  }
  return { schedule, poster };
}

const assets = new Map([
  ['/favicon.ico', ['guidearr.ico', 'image/x-icon']],
  ['/guidearr.ico', ['guidearr.ico', 'image/x-icon']],
  ['/guidearr.png', ['guidearr.png', 'image/png']],
  ...[16, 32, 64, 128, 180].map(size => [`/guidearr-${size}.png`, [`guidearr-${size}.png`, 'image/png']]),
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/guidearr.html', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/theme.js', ['theme.js', 'text/javascript; charset=utf-8']],
  ['/schedule.js', ['schedule.js', 'text/javascript; charset=utf-8']],
  ['/networks.js', ['networks.js', 'text/javascript; charset=utf-8']],
  ['/networks.svg', ['networks.svg', 'image/svg+xml']],
  ['/studios.svg', ['studios.svg', 'image/svg+xml']],
  ['/movies.js', ['movies.js', 'text/javascript; charset=utf-8']],
  ['/timezone.js', ['timezone.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']]
]);

export async function createApp(config, service = createSonarrService(config), radarrService = createRadarrService(config)) {
  const pkg = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'));
  let build = {};
  try { build = JSON.parse(await readFile(new URL('./build-info.json', import.meta.url), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const info = publicBuildInfo(pkg.version, build.buildDate);
  const files = new Map(await Promise.all([...assets].map(async ([route, [file, type]]) =>
    [route, { type, bytes: await readFile(new URL(`./public/${file}`, import.meta.url)) }]
  )));
  let active = 0;
  const server = http.createServer({ maxHeaderSize: 8192 }, async (req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cache-Control', 'no-store');
    const send = (code, value, type = 'application/json; charset=utf-8') => {
      res.writeHead(code, { 'Content-Type': type });
      res.end(req.method === 'HEAD' ? undefined : Buffer.isBuffer(value) ? value : JSON.stringify(value));
    };
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.setHeader('Allow', 'GET, HEAD');
      req.resume();
      return send(405, { error: 'Read-only service' });
    }
    if (active >= 64) return send(503, { error: 'Please try again later' });
    active++;
    try {
      // Match raw paths, not decoded/normalized filesystem paths; no query parameters accepted.
      const path = req.url;
      if (path === '/healthz') return send(200, { ok: true });
      if (path === '/api/info') return send(200, info);
      if (path === '/api/mode') return send(200, { demo: config.demo, moviesConfigured: config.demo || Boolean(radarrService) });
      const asset = files.get(path);
      if (asset) return send(200, asset.bytes, asset.type);
      if (!config.demo && path === '/api/schedule') return send(200, await service.schedule());
      if (!config.demo && path === '/api/movies') {
        if (!radarrService) return send(503, { code: 'RADARR_NOT_CONFIGURED', error: 'Movies are not configured.' });
        return send(200, await radarrService.schedule());
      }
      const movieMatch = /^\/movie-posters\/([1-9]\d{0,9})\.jpg$/.exec(path);
      if (!config.demo && movieMatch && radarrService) {
        const bytes = await radarrService.poster(Number(movieMatch[1]));
        if (bytes) {
          res.setHeader('Cache-Control', 'public, max-age=300');
          return send(200, bytes, 'image/jpeg');
        }
      }
      const match = /^\/posters\/([1-9]\d{0,9})\.jpg$/.exec(path);
      if (!config.demo && match) {
        const bytes = await service.poster(Number(match[1]));
        if (bytes) {
          res.setHeader('Cache-Control', 'public, max-age=300');
          return send(200, bytes, 'image/jpeg');
        }
      }
      return send(404, { error: 'Not found' });
    } catch {
      send(503, { error: 'Schedule temporarily unavailable. Please try again shortly.' });
    } finally {
      active--;
    }
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5000;
  server.maxRequestsPerSocket = 100;
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const config = await readConfig();
    const server = await createApp(config);
    server.on('error', () => { console.error('Guidearr could not start its listener.'); process.exitCode = 1; });
    server.listen(config.port, config.host, () => console.log('Guidearr is ready.'));
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close());
  } catch {
    console.error('Guidearr could not start. Check server configuration and secret-file access.');
    process.exitCode = 1;
  }
}
