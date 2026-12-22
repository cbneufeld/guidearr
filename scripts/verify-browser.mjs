import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp, readConfig } from '../server.js';
import { createMovieDemo } from '../public/movies.js';

// Optional development tooling: PLAYWRIGHT_MODULE can point to a temporary install.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const server = await createApp(await readConfig({ DEMO: 'true' }));
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const refresh = path => Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === path),
    page.getByRole('button', { name: 'Refresh' }).click()
  ]);
  const errors = [];
  const external = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('request', request => {
    if (/^https?:/.test(request.url()) && !request.url().startsWith(origin + '/')) external.push(request.url());
  });
  await page.clock.install();
  const poster = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"><rect width="300" height="450" fill="#493e91"/></svg>'
  );
  const overview = 'This full episode description remains visible inside the larger card. '.repeat(25);
  const episodes = ['HBO', 'Disney+', 'Unknown Network'].map((network, i) => ({
    id: i + 1, seriesId: i + 1, seasonNumber: 2, episodeNumber: i + 8,
    title: `Episode ${i + 1}`, overview, runtime: 47, airDateUtc: new Date().toISOString(),
    poster, status: 'downloading',
    series: { title: 'Browser test series', network, year: 2026, genres: ['Drama', 'Mystery'],
      certification: 'TV-14', status: 'continuing', overview: 'The full series synopsis.' }
  }));
  let scheduleRequests = 0;
  let movieRequests = 0;
  await page.route('**/api/mode', route => route.fulfill({ json: { demo: false, moviesConfigured: true } }));
  await page.route('**/api/movies', route => {
    movieRequests++;
    return route.fulfill({ json: createMovieDemo() });
  });
  await page.route('**/api/schedule', route => {
    scheduleRequests++;
    return route.fulfill({ json: { episodes, updatedAt: new Date().toISOString(), stale: false, queueAvailable: true } });
  });
  await page.goto(origin);
  await page.locator('.card').first().waitFor();
  await page.waitForLoadState('networkidle');
  assert.equal(await page.locator('.card').count(), 3);
  assert.equal(await page.locator('.net-list .network-logo').count(), 0);
  assert.equal(await page.locator('.net-list .network-name').first().innerText(), 'HBO');
  assert.equal(await page.locator('.network-fallback').first().getAttribute('aria-label'), 'Unknown Network');
  const iconWidth = await page.locator('.network-logo use').first().evaluate(el => el.getBBox().width);
  assert.ok(iconWidth > 0, 'External local SVG symbols must render');
  const checkCardBadges = async () => {
    const cards = await page.locator('.card').evaluateAll(cards => cards.map(card => {
      const bounds = card.getBoundingClientRect();
      const badge = card.querySelector('.card-network').getBoundingClientRect();
      const meta = card.querySelector('.meta').getBoundingClientRect();
      const title = card.querySelector('h3').getBoundingClientRect();
      return {
        width: badge.width, height: badge.height, right: bounds.right - badge.right,
        top: badge.top - bounds.top, overlaps: meta.right > badge.left || title.top < badge.bottom,
        overflowing: card.scrollWidth > card.clientWidth
      };
    }));
    for (const card of cards) {
      assert.equal(card.width, 80);
      assert.equal(card.height, 32);
      assert.ok(Math.abs(card.right - 15) <= 1 && Math.abs(card.top - 13) <= 1);
      assert.equal(card.overlaps, false, 'Badges must not overlap show/episode text');
      assert.equal(card.overflowing, false);
    }
    assert.equal(await page.locator('.card .meta .network-logo').count(), 0);
  };
  await checkCardBadges();
  if (process.env.GUIDEARR_SCREENSHOT_DIR) {
    await page.locator('#app').screenshot({ path: `${process.env.GUIDEARR_SCREENSHOT_DIR}/cards-desktop.png` });
  }

  const first = page.locator('.card').first();
  const dialog = page.locator('#episode-dialog');
  await first.click();
  assert.ok(await dialog.evaluate(el => el.open));
  assert.equal(await page.locator('#episode-title').innerText(), 'Episode 1');
  assert.equal(await page.locator('#episode-summary').textContent(), overview);
  assert.ok((await page.locator('.detail-facts').innerText()).includes('47 minutes'));
  await page.waitForFunction(() => document.querySelector('.detail-art .network-logo use')?.getBBox().height > 0);
  assert.ok(await page.locator('.detail-art .network-logo use').evaluate(el => el.getBBox().height > 0));
  await page.keyboard.press('Tab');
  assert.equal(await first.evaluate(el => el === document.activeElement), false);
  await page.keyboard.press('Escape');
  assert.equal(await dialog.evaluate(el => el.open), false);
  assert.ok(await first.evaluate(el => el === document.activeElement));
  await page.keyboard.press('Enter');
  assert.ok(await dialog.evaluate(el => el.open));
  await page.locator('#episode-close').click();
  await first.focus();
  await page.keyboard.press('Space');
  assert.ok(await dialog.evaluate(el => el.open));
  await page.mouse.click(2, 2);
  assert.equal(await dialog.evaluate(el => el.open), false);

  await page.getByRole('button', { name: 'Filter HBO', exact: true }).click();
  assert.equal(await page.locator('.card').count(), 1);
  await page.getByRole('button', { name: 'Clear filter', exact: true }).click();
  assert.equal(await page.locator('.card').count(), 3);
  assert.equal(scheduleRequests, 1, 'Filtering must not refetch the schedule');
  await page.clock.fastForward(65000);
  assert.equal(scheduleRequests, 1, 'No timed schedule refresh is allowed');
  await refresh('/api/schedule');
  await page.waitForLoadState('networkidle');
  assert.equal(scheduleRequests, 2, 'Refresh must explicitly request the schedule');

  if (process.env.GUIDEARR_SCREENSHOT_DIR) {
    await first.click();
    await page.screenshot({ path: `${process.env.GUIDEARR_SCREENSHOT_DIR}/episode-desktop.png` });
    await page.locator('.detail-art .network-logo').screenshot({ path: `${process.env.GUIDEARR_SCREENSHOT_DIR}/network-detail.png` });
    await page.keyboard.press('Escape');
  }
  await page.getByRole('button', { name: 'Filter HBO', exact: true }).click();
  await page.getByRole('button', { name: 'Movies', exact: true }).click();
  await page.locator('.movie-card').first().waitFor();
  assert.equal(await page.getByRole('button', { name: 'Movies', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(movieRequests, 1);
  assert.equal(await page.locator('#app .release-cinema').count(), 0);
  assert.ok(await page.locator('#app .release-digital').count() > 0);
  await checkCardBadges();
  const movieCard = page.locator('.movie-card').filter({ has: page.getByRole('heading', { name: 'Glass Harbour' }) }).first();
  await movieCard.click();
  assert.equal(await page.locator('#episode-title').innerText(), 'Glass Harbour');
  assert.match(await page.locator('.detail-facts').innerText(), /digital release/i);
  assert.match(await page.locator('.detail-facts').innerText(), /physical release/i);
  assert.doesNotMatch(await page.locator('.detail-facts').innerText(), /air time/i);
  if (process.env.GUIDEARR_SCREENSHOT_DIR) {
    await page.screenshot({ path: `${process.env.GUIDEARR_SCREENSHOT_DIR}/movie-detail.png` });
  }
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Filter Cinema', exact: true }).click();
  assert.ok(await page.locator('#app .release-cinema').count() > 0);
  await page.getByRole('button', { name: 'Filter Drama', exact: true }).click();
  assert.ok(await page.locator('.movie-card').count() > 0);
  await refresh('/api/movies');
  await page.waitForLoadState('networkidle');
  assert.equal(movieRequests, 2);
  assert.equal(scheduleRequests, 2);
  await page.getByRole('button', { name: 'TV Shows', exact: true }).click();
  assert.equal(await page.locator('.card').count(), 1);
  assert.equal(await page.getByRole('button', { name: 'Filter HBO', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(scheduleRequests, 2);
  await page.getByRole('button', { name: 'Movies', exact: true }).click();
  assert.equal(movieRequests, 2);
  assert.equal(await page.getByRole('button', { name: 'Filter Drama', exact: true }).getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: 'Reset movie filters', exact: true }).click();
  await page.clock.fastForward(65000);
  assert.equal(movieRequests, 2);
  if (process.env.GUIDEARR_SCREENSHOT_DIR) {
    await page.screenshot({ path: `${process.env.GUIDEARR_SCREENSHOT_DIR}/movies-desktop.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await checkCardBadges();
  await movieCard.click();
  assert.ok(await dialog.evaluate(el => el.open && el.scrollWidth <= el.clientWidth));
  await page.keyboard.press('Escape');
  if (process.env.GUIDEARR_SCREENSHOT_DIR) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: `${process.env.GUIDEARR_SCREENSHOT_DIR}/movies-mobile.png`, fullPage: true });
  }
  await page.getByRole('button', { name: 'TV Shows', exact: true }).click();
  await page.getByRole('button', { name: 'Clear filter', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await checkCardBadges();
  if (process.env.GUIDEARR_SCREENSHOT_DIR) {
    await page.locator('#app').screenshot({ path: `${process.env.GUIDEARR_SCREENSHOT_DIR}/cards-mobile.png` });
  }
  await first.click();
  const bounds = await dialog.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 391);
  assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 845);
  assert.equal(await dialog.evaluate(el => el.scrollWidth > el.clientWidth), false);
  if (process.env.GUIDEARR_SCREENSHOT_DIR) {
    await page.screenshot({ path: `${process.env.GUIDEARR_SCREENSHOT_DIR}/episode-mobile.png` });
  }
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 320, height: 740 });
  await checkCardBadges();
  await page.route('**/api/schedule', route => route.fulfill({ json: { episodes: [], updatedAt: new Date().toISOString() } }));
  await page.getByRole('button', { name: 'Refresh' }).click();
  await page.getByText('No episodes scheduled in this period.').waitFor();
  await page.route('**/api/mode', route => route.fulfill({ json: { demo: false, moviesConfigured: false } }));
  await page.reload();
  await page.getByText('No episodes scheduled in this period.').waitFor();
  const movieCount = movieRequests;
  await page.getByRole('button', { name: 'Movies', exact: true }).click();
  await page.getByRole('heading', { name: 'Connect your movies' }).waitFor();
  assert.equal(movieRequests, movieCount);
  await page.getByRole('button', { name: 'TV Shows', exact: true }).click();
  await page.getByText('No episodes scheduled in this period.').waitFor();
  const longEpisodes = Array.from({ length: 40 }, (_, index) => ({
    ...episodes[0], id: index + 100, title: `Long-list episode ${index}`,
    series: { ...episodes[0].series, network: `Network ${String(index).padStart(2, '0')}`,
      genres: [`Genre ${String(index).padStart(2, '0')}`] }
  }));
  await page.route('**/api/schedule', route => route.fulfill({
    json: { episodes: longEpisodes, updatedAt: new Date().toISOString() }
  }));
  await page.route('**/api/mode', route => route.fulfill({ json: { demo: false, moviesConfigured: true } }));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.reload();
  await page.locator('.card').first().waitFor();
  const networkSection = page.locator('[data-filter-section="networks"]');
  const genreSection = page.locator('[data-filter-section="genres"]');
  const networkList = networkSection.locator('[data-filter-scroll]');
  const genreList = genreSection.locator('[data-filter-scroll]');
  for (const list of [networkList, genreList]) {
    assert.ok(await list.evaluate(el => el.clientHeight <= 180 && el.scrollHeight > el.clientHeight));
  }
  assert.ok(await page.locator('#sidebar').evaluate(el => el.clientHeight <= window.innerHeight - 175));
  const distantNetwork = page.getByRole('button', { name: 'Filter Network 20', exact: true });
  await distantNetwork.scrollIntoViewIfNeeded();
  const networkScroll = await networkList.evaluate(el => el.scrollTop);
  await distantNetwork.click();
  assert.equal(await page.locator('.card').count(), 1);
  assert.ok(Math.abs(await networkList.evaluate(el => el.scrollTop) - networkScroll) <= 1);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.network), 'network 20');
  const distantGenre = page.getByRole('button', { name: 'Filter Genre 20', exact: true });
  await distantGenre.scrollIntoViewIfNeeded();
  const genreScroll = await genreList.evaluate(el => el.scrollTop);
  await distantGenre.click();
  assert.equal(await page.locator('.card').count(), 1);
  assert.equal(await page.locator('[data-tab="week"] .tcnt').innerText(), '1');
  assert.ok(Math.abs(await genreList.evaluate(el => el.scrollTop) - genreScroll) <= 1);
  const genreSummary = genreSection.locator('summary');
  await genreSummary.focus();
  await page.keyboard.press('Enter');
  assert.equal(await genreSection.evaluate(el => el.open), false);
  await page.getByRole('button', { name: 'Movies', exact: true }).click();
  await page.locator('.movie-card').first().waitFor();
  assert.equal(await page.locator('[data-filter-section="genres"]').evaluate(el => el.open), true);
  await page.getByRole('button', { name: 'Filter Drama', exact: true }).click();
  await page.getByRole('button', { name: 'TV Shows', exact: true }).click();
  assert.equal(await genreSection.evaluate(el => el.open), false);
  assert.equal(await distantNetwork.getAttribute('aria-pressed'), 'true');
  await genreSummary.focus();
  await page.keyboard.press('Space');
  await page.waitForFunction(() => {
    const list = document.querySelector('[data-filter-scroll="genres"]');
    return list.closest('details').open && list.scrollTop > 0;
  });
  assert.equal(await distantGenre.getAttribute('aria-pressed'), 'true');
  assert.ok(Math.abs(await genreList.evaluate(el => el.scrollTop) - genreScroll) <= 1);
  const networkSummary = networkSection.locator('summary');
  await networkSummary.click();
  await page.locator('[data-tab="nextweek"]').click();
  assert.equal(await networkSection.evaluate(el => el.open), false);
  await page.locator('[data-tab="week"]').click();
  await networkSummary.click();
  await page.waitForFunction(() => document.querySelector('[data-filter-scroll="networks"]').scrollTop > 0);
  await page.getByRole('button', { name: 'Clear genres', exact: true }).click();
  await page.getByRole('button', { name: 'Clear filter', exact: true }).click();
  assert.equal(await page.locator('.card').count(), 40);
  if (process.env.GUIDEARR_SCREENSHOT_DIR) {
    await page.locator('#sidebar').screenshot({ path: `${process.env.GUIDEARR_SCREENSHOT_DIR}/sidebar-filters.png` });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  for (const list of [networkList, genreList]) {
    assert.ok(await list.evaluate(el => el.clientHeight <= 180 && el.scrollHeight > el.clientHeight));
  }
  await networkSummary.click();
  await genreSummary.click();
  assert.equal(await networkSection.evaluate(el => el.open), false);
  assert.equal(await genreSection.evaluate(el => el.open), false);
  const overflow = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth, viewport: window.innerWidth,
    scrollable: [...document.querySelectorAll('body, body *')].filter(el => el.clientWidth && el.scrollWidth > el.clientWidth)
      .slice(0, 12).map(el => ({ tag: el.tagName, class: el.className?.baseVal ?? el.className, client: el.clientWidth, scroll: el.scrollWidth })),
    elements: [...document.querySelectorAll('body *')].map(el => ({
      tag: el.tagName, class: el.className?.baseVal ?? el.className,
      right: Math.round(el.getBoundingClientRect().right + window.scrollX)
    })).filter(el => el.right > window.innerWidth + 1).slice(0, 10)
  }));
  assert.ok(overflow.width <= overflow.viewport, JSON.stringify(overflow));
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log('Browser checks passed: TV/Movies flows, combined TV genres/networks, collapsible scrollable filters, keyboard/focus/scroll persistence, mobile layout and manual-only refresh.');
} finally {
  await browser.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
