import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createApp, readConfig } from '../server.js';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const manifest = JSON.parse(await readFile(new URL('../public/brand-artwork.json', import.meta.url), 'utf8'));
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
  const errors = [];
  const external = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (!request.url().startsWith(origin) && !request.url().startsWith('data:')) external.push(request.url());
  });
  await page.goto(origin);
  await page.locator('.card').first().waitFor();
  for (const file of ['networks.svg', 'studios.svg']) {
    const response = await page.request.get(`${origin}/${file}`);
    assert.equal(response.status(), 200);
    assert.match(response.headers()['content-type'], /image\/svg\+xml/);
  }
  // Exercise every external <use> reference, not just the brands in demo data.
  await page.evaluate(entries => {
    const cards = document.createElement('div');
    cards.className = 'cards';
    cards.id = 'artwork-gallery';
    for (const { file, id } of entries) {
      const card = document.createElement('article');
      card.className = 'card';
      card.dataset.artwork = `${file}#${id}`;
      const body = document.createElement('div');
      body.className = 'body detail-art';
      const label = document.createElement('h3');
      label.textContent = `${file}#${id}`;
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', file === 'networks.svg' ? 'network-logo' : 'studio-logo');
      svg.setAttribute('viewBox', '0 0 120 44');
      const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
      use.setAttribute('href', `/${file}#${id}`);
      svg.append(use);
      body.append(label, svg);
      card.append(body);
      cards.append(card);
    }
    document.getElementById('app').replaceChildren(cards);
  }, manifest);
  await page.waitForLoadState('networkidle');
  const bounds = await page.locator('#artwork-gallery svg').evaluateAll(elements => elements.map(svg => {
    const { x, y, width, height } = svg.getBBox();
    return { id: svg.querySelector('use').getAttribute('href'), x, y, width, height };
  }));
  assert.equal(bounds.length, manifest.length);
  for (const box of bounds) {
    assert.ok(box.width > 1 && box.height > 1, `Empty artwork: ${JSON.stringify(box)}`);
    assert.ok(box.width >= 100 || box.height >= 35, `Artwork has excessive blank margins: ${JSON.stringify(box)}`);
    assert.ok(box.x >= -0.5 && box.y >= -0.5 && box.x + box.width <= 120.5 && box.y + box.height <= 44.5,
      `Artwork extends outside its viewport: ${JSON.stringify(box)}`);
  }
  const setTheme = async theme => {
    if (await page.locator('html').getAttribute('data-theme') !== theme) {
      await page.getByRole('switch', { name: 'Daylight mode' }).click();
    }
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
  };
  const darkInks = new Map();
  for (const theme of ['dark', 'light']) {
    await setTheme(theme);
    for (const { file, id } of manifest) {
      const key = `${file}#${id}`;
      const logo = page.locator(`[data-artwork="${key}"] svg`);
      // Hold the backdrop constant: a theme-specific badge background alone
      // must not make this test pass when the logo's own ink is still fixed.
      await logo.evaluate(svg => {
        svg.style.backgroundColor = '#808080';
        svg.style.borderColor = '#808080';
      });
      const pixels = await logo.screenshot({ animations: 'disabled' });
      if (theme === 'dark') darkInks.set(key, pixels);
      else assert.notDeepEqual(pixels, darkInks.get(key), `${key} must repaint its ink when the theme changes`);
      await logo.evaluate(svg => svg.removeAttribute('style'));
    }
    if (process.env.GUIDEARR_SCREENSHOT_DIR) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: `${process.env.GUIDEARR_SCREENSHOT_DIR}/artwork-${theme}.png`, fullPage: true });
      await page.locator('[data-artwork="networks.svg#history"] svg').screenshot({
        path: `${process.env.GUIDEARR_SCREENSHOT_DIR}/history-${theme}.png`
      });
    }
  }
  await page.reload();
  await page.getByRole('button', { name: 'Movies', exact: true }).click();
  await page.locator('.movie-card .studio-logo').first().waitFor();
  assert.ok(await page.locator('.movie-card .release-badge').count() > 0);
  const card = page.locator('.movie-card').filter({ has: page.locator('.studio-logo') }).first();
  await card.click();
  await page.locator('#episode-dialog[open] .studio-logo').waitFor();
  assert.ok(await page.locator('#episode-dialog .release-badge').count() > 0);
  await page.locator('#episode-close').click();
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ['dark', 'light']) {
      await setTheme(theme);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.GUIDEARR_SCREENSHOT_DIR && width !== 390) {
        await page.screenshot({ path: `${process.env.GUIDEARR_SCREENSHOT_DIR}/movie-artwork-${width}-${theme}.png`, fullPage: true });
      }
      await card.click();
      assert.ok(await page.locator('#episode-dialog').evaluate(el => el.open && el.scrollWidth <= el.clientWidth),
        `Movie detail artwork must fit at ${width}px in ${theme} mode`);
      if (process.env.GUIDEARR_SCREENSHOT_DIR && width === 320) {
        await page.screenshot({ path: `${process.env.GUIDEARR_SCREENSHOT_DIR}/movie-artwork-dialog-${theme}.png` });
      }
      await page.locator('#episode-close').click();
    }
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, [], 'Artwork must not trigger external requests');
  console.log(`Artwork browser checks passed: ${manifest.length} nonempty, unclipped local logos with verified theme-dependent ink, both themes, movie cards/dialogs, and desktop/mobile layout.`);
} finally {
  await browser.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
