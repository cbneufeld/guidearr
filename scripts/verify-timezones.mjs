import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp, readConfig } from '../server.js';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const server = await createApp(await readConfig({ DEMO: 'true' }));
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });
const poster = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"><rect width="300" height="450" fill="#493e91"/></svg>');

async function viewer(timezoneId, time = '2026-12-09T12:00:00Z', airDates = ['2026-12-09T07:30:00Z']) {
  const context = await browser.newContext({ timezoneId, locale: 'en-US', viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage disabled'); } });
    navigator.geolocation.getCurrentPosition = () => { throw new Error('Location lookup forbidden'); };
  });
  await page.clock.install({ time: new Date(time) });
  const requests = { mode: 0, tv: 0, movies: 0 };
  await page.route('**/api/mode', route => {
    requests.mode++;
    return route.fulfill({ json: { demo: false, moviesConfigured: true } });
  });
  await page.route('**/api/schedule', route => {
    requests.tv++;
    return route.fulfill({ json: {
      episodes: airDates.map((airDateUtc, index) => ({
        id: index + 1, seriesId: 1, title: `Episode ${index + 1}`, seasonNumber: 1, episodeNumber: index + 1,
        airDateUtc, poster, status: 'waiting', overview: 'Timezone verification episode.',
        series: { title: 'Local time show', network: 'HBO', genres: ['Drama'] }
      })), updatedAt: time, stale: false, queueAvailable: true
    } });
  });
  await page.route('**/api/movies', route => {
    requests.movies++;
    return route.fulfill({ json: {
      movies: [{ id: 7, title: 'Calendar-date movie', year: 2026, genres: ['Drama'], poster,
        overview: 'Movie release dates do not move.', status: 'available', releases: { digital: '2026-12-08' } }],
      events: [{ id: '7:digital:2026-12-08', movieId: 7, type: 'digital', date: '2026-12-08' }],
      updatedAt: time, stale: false, queueAvailable: true
    } });
  });
  await page.goto(origin);
  // Calendar-week mode intentionally includes releases from earlier this week.
  await page.getByLabel('Week starts').selectOption('sunday');
  await page.locator('.card').first().waitFor();
  return { context, page, requests, errors };
}

try {
  const scenarios = [
    { zone: 'America/New_York', day: '2026-12-09', clock: '02:30 EST', date: 'December 9, 2026' },
    { zone: 'America/Los_Angeles', day: '2026-12-08', clock: '23:30 PST', date: 'December 8, 2026' },
    { zone: 'Asia/Tokyo', day: '2026-12-09', clock: '16:30 GMT+9', date: 'December 9, 2026' }
  ];
  for (const scenario of scenarios) {
    const { context, page, requests, errors } = await viewer(scenario.zone);
    try {
      assert.ok((await page.locator('#time-zone').innerText()).includes(scenario.zone));
      assert.ok((await page.locator('.card .meta').innerText()).includes(scenario.clock));
      assert.equal(await page.locator(`[data-day="${scenario.day}"]`).count(), 1);
      await page.locator('.card').first().click();
      assert.ok((await page.locator('.detail-facts').innerText()).includes(scenario.clock));
      assert.ok((await page.locator('.detail-facts').innerText()).includes(scenario.date));
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Movies', exact: true }).click();
      await page.locator('.movie-card').waitFor();
      assert.equal(await page.locator('[data-day="2026-12-08"]').count(), 1);
      await page.locator('.movie-card').click();
      assert.match(await page.locator('.detail-facts').innerText(), /December 8, 2026/);
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'TV Shows', exact: true }).click();
      if (scenario.zone === 'America/New_York') {
        await page.getByRole('button', { name: 'Filter HBO', exact: true }).click();
        await page.getByRole('button', { name: 'Filter Drama', exact: true }).click();
        await page.locator('[data-day="2026-12-09"]').click();
        const counts = { ...requests };
        await page.evaluate(() => {
          // Chromium locks context-level timezone overrides; change the browser's
          // default Intl zone instead, preserving all explicit-zone formatting.
          const Original = Intl.DateTimeFormat;
          function LocalFormat(locales, options) {
            return new Original(locales, { timeZone: 'America/Los_Angeles', ...options });
          }
          Object.setPrototypeOf(LocalFormat, Original);
          LocalFormat.prototype = Original.prototype;
          Intl.DateTimeFormat = LocalFormat;
          window.dispatchEvent(new Event('focus'));
        });
        assert.match(await page.locator('#time-zone').innerText(), /America\/Los_Angeles/);
        assert.match(await page.locator('.card .meta').innerText(), /23:30 PST/);
        assert.equal(await page.locator('[data-day="2026-12-08"]').count(), 1);
        assert.equal(await page.locator('.mc-day.sel').count(), 0);
        assert.equal(await page.getByRole('button', { name: 'Filter HBO', exact: true }).getAttribute('aria-pressed'), 'true');
        assert.equal(await page.getByRole('button', { name: 'Filter Drama', exact: true }).getAttribute('aria-pressed'), 'true');
        assert.deepEqual(requests, counts);
        await page.getByRole('button', { name: 'Movies', exact: true }).click();
        assert.equal(await page.locator('[data-day="2026-12-08"]').count(), 1);
        assert.deepEqual(requests, counts);
      }
      const counts = { ...requests };
      await page.clock.fastForward(120000);
      assert.deepEqual(requests, counts);
      await page.setViewportSize({ width: 320, height: 740 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
  for (const [time, airDates, expected] of [
    ['2026-03-08T05:00:00Z', ['2026-03-08T06:30:00Z', '2026-03-08T07:30:00Z'], ['01:30 EST', '03:30 EDT']],
    ['2026-11-01T04:00:00Z', ['2026-11-01T05:30:00Z', '2026-11-01T06:30:00Z'], ['01:30 EDT', '01:30 EST']]
  ]) {
    const { context, page, errors } = await viewer('America/New_York', time, airDates);
    try {
      const clocks = await page.locator('.card .meta').allInnerTexts();
      assert.equal(clocks.length, 2);
      for (let i = 0; i < 2; i++) assert.ok(clocks[i].includes(expected[i]));
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
  console.log('Timezone browser checks passed: Eastern/Pacific/Tokyo auto-detection, local day/date/details, DST transitions, stable movie dates, live zone changes, no storage/location access, no refetch and mobile layout.');
} finally {
  await browser.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
