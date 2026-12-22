import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp, readConfig } from '../server.js';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const server = await createApp(await readConfig({ DEMO: 'true' }));
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
});
const paletteNames = ['Violet', 'Indigo', 'Ocean', 'Sky', 'Teal', 'Forest', 'Lime', 'Amber', 'Orange', 'Coral', 'Rose', 'Slate'];
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 }, timezoneId: 'America/Los_Angeles', colorScheme: 'light'
  });
  const page = await context.newPage();
  const errors = [];
  const requests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()); });
  await page.route('**/api/info', route => route.fulfill({
    json: { version: '0.2.1-alpha.42', buildDate: '2026-12-12' }
  }));
  await page.goto(origin);
  await page.locator('.card').first().waitFor();
  await page.waitForLoadState('networkidle');
  assert.equal(await page.locator('.logo > span').last().innerText(), 'Guidearr');
  assert.ok(await page.locator('.logo-icon').evaluate(img => img.complete && img.naturalWidth > 0));
  assert.equal(await page.locator('link[rel="icon"][sizes="32x32"]').getAttribute('href'), '/guidearr-32.png');
  const toggle = page.getByRole('switch', { name: 'Daylight mode' });
  const link = page.locator('#build-info');
  const paletteToggle = page.getByRole('button', { name: 'Change colour palette' });
  const checkControlRow = async () => {
    await page.locator('.appearance-controls').scrollIntoViewIfNeeded();
    const refresh = await page.getByRole('button', { name: 'Refresh', exact: true }).boundingBox();
    const palette = await paletteToggle.boundingBox();
    const theme = await toggle.boundingBox();
    assert.ok(refresh.x + refresh.width <= palette.x && palette.x + palette.width <= theme.x);
    assert.ok(Math.abs(refresh.y + refresh.height / 2 - theme.y - theme.height / 2) <= 1);
    assert.ok(Math.abs(palette.y + palette.height / 2 - theme.y - theme.height / 2) <= 1);
    assert.ok(refresh.width >= 44 && refresh.height >= 44 && palette.width >= 44 && palette.height >= 44);
    const version = await link.boundingBox();
    assert.ok(version.y >= theme.y + theme.height, 'Version must sit below the utility row');
  };
  const checkPalettePosition = async () => {
    const panel = await page.locator('#palette-panel').boundingBox();
    const controls = await page.locator('.appearance-controls').boundingBox();
    const viewport = page.viewportSize();
    assert.ok(panel.x >= 0 && panel.x + panel.width <= viewport.width);
    assert.ok(panel.y >= 0 && panel.y + panel.height <= controls.y, 'Palette must open above the footer controls');
  };
  await checkControlRow();
  assert.equal(await page.locator('.appearance-controls #build-info').count(), 0);
  assert.equal(await page.locator('.page-footer #build-info').count(), 1);
  assert.equal(await page.locator('.page-footer').evaluate(el => getComputedStyle(el).position), 'static');
  assert.equal(await page.locator('.appearance-controls #refresh').count(), 1);
  assert.equal(await page.locator('.page-footer .appearance-controls').count(), 1);
  assert.equal(await page.locator('.topbar #refresh').count(), 0);
  assert.equal(await page.locator('.appearance-controls').evaluate(el => getComputedStyle(el).boxShadow), 'none');
  assert.equal(await page.locator('html').getAttribute('data-palette'), 'violet');
  assert.equal(await link.innerText(), '0.2.1-alpha.42 (Dec. 12, 2026)');
  assert.equal(await link.getAttribute('href'), 'https://github.com/cbneufeld/guidearr');
  assert.equal(await link.getAttribute('target'), '_blank');
  assert.ok((await link.getAttribute('rel')).includes('noopener'));
  assert.equal(await toggle.getAttribute('aria-checked'), 'false');
  const moon = await toggle.locator('.theme-moon').boundingBox();
  const track = await toggle.locator('.theme-track').boundingBox();
  const sun = await toggle.locator('.theme-sun').boundingBox();
  assert.ok(moon.x + moon.width < track.x && track.x + track.width < sun.x);
  assert.equal(await toggle.innerText(), '');
  const dark = await page.locator('body').evaluate(el => getComputedStyle(el).backgroundColor);
  if (process.env.GUIDEARR_SCREENSHOT_DIR) {
    await page.screenshot({ path: `${process.env.GUIDEARR_SCREENSHOT_DIR}/appearance-dark.png`, fullPage: true });
  }

  await page.getByRole('button', { name: 'Filter HBO', exact: true }).click();
  const cards = await page.locator('#app').innerHTML();
  const before = [...requests];
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-checked'), 'true');
  assert.notEqual(await page.locator('body').evaluate(el => getComputedStyle(el).backgroundColor), dark);
  assert.equal(await page.locator('#app').innerHTML(), cards);
  assert.deepEqual(requests, before, 'Appearance changes must not request schedules or metadata');
  await paletteToggle.click();
  assert.equal(await paletteToggle.getAttribute('aria-expanded'), 'true');
  await checkPalettePosition();
  assert.equal(await page.locator('#palette-panel .palette-option').count(), 12);
  const swatches = await page.locator('#palette-panel .palette-option').evaluateAll(options =>
    options.map(option => ({ width: option.getBoundingClientRect().width,
      height: option.getBoundingClientRect().height, text: option.textContent.trim(),
      name: option.getAttribute('aria-label') })));
  for (const swatch of swatches) {
    assert.ok(Math.abs(swatch.width - swatch.height) <= 1 && swatch.width >= 44);
    assert.equal(swatch.text, '');
    assert.ok(paletteNames.includes(swatch.name));
  }
  const rowTops = await page.locator('#palette-panel .palette-option').evaluateAll(options =>
    [...new Set(options.map(option => Math.round(option.getBoundingClientRect().top)))]);
  assert.equal(rowTops.length, 2);
  assert.ok(await page.getByRole('button', { name: 'Violet', exact: true }).evaluate(el => el === document.activeElement));
  assert.equal(await page.getByRole('button', { name: 'Violet', exact: true })
    .evaluate(el => getComputedStyle(el, '::before').borderLeftStyle), 'solid');
  await page.keyboard.press('Escape');
  assert.equal(await paletteToggle.getAttribute('aria-expanded'), 'false');
  assert.ok(await paletteToggle.evaluate(el => el === document.activeElement));
  await paletteToggle.click();
  await page.locator('.logo').click();
  assert.equal(await paletteToggle.getAttribute('aria-expanded'), 'false');
  for (const palette of [...paletteNames.filter(name => name !== 'Ocean'), 'Ocean']) {
    await paletteToggle.click();
    await page.getByRole('button', { name: palette, exact: true }).click();
    assert.equal(await page.locator('html').getAttribute('data-palette'), palette.toLowerCase());
    assert.equal(await paletteToggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.locator('#app').innerHTML(), cards);
  }
  assert.deepEqual(requests, before, 'Palette changes must not refetch schedules or metadata');
  if (process.env.GUIDEARR_SCREENSHOT_DIR) {
    await page.screenshot({ path: `${process.env.GUIDEARR_SCREENSHOT_DIR}/appearance-daylight.png`, fullPage: true });
    await paletteToggle.click();
    await page.screenshot({ path: `${process.env.GUIDEARR_SCREENSHOT_DIR}/palette-open.png` });
    await page.keyboard.press('Escape');
  }
  await page.reload();
  await page.locator('.card').first().waitFor();
  assert.equal(await toggle.getAttribute('aria-checked'), 'true');
  assert.equal(await page.locator('html').getAttribute('data-palette'), 'ocean');
  await page.getByRole('button', { name: 'Movies', exact: true }).click();
  await page.locator('.movie-card').first().waitFor();
  assert.equal(await toggle.getAttribute('aria-checked'), 'true');
  await toggle.focus();
  await page.keyboard.press('Space');
  assert.equal(await toggle.getAttribute('aria-checked'), 'false');
  await page.keyboard.press('Enter');
  assert.equal(await toggle.getAttribute('aria-checked'), 'true');

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 740 });
    for (const theme of ['light', 'dark']) {
      if (await page.locator('html').getAttribute('data-theme') !== theme) await toggle.click();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      await checkControlRow();
      const controls = await page.locator('.appearance-controls').boundingBox();
      assert.ok(controls.x >= 0 && controls.x + controls.width <= width);
      assert.ok(controls.y >= 0 && controls.y + controls.height <= 740);
      for (const palette of paletteNames) {
        await paletteToggle.click();
        await checkPalettePosition();
        await page.getByRole('button', { name: palette, exact: true }).click();
        assert.equal(await page.locator('html').getAttribute('data-palette'), palette.toLowerCase());
        assert.equal(await page.locator(`#palette-panel [data-palette="${palette.toLowerCase()}"]`).getAttribute('aria-pressed'), 'true');
      }
      const shell = await page.locator('.shell').boundingBox();
      const footer = await page.locator('.page-footer').boundingBox();
      assert.ok(footer.y >= shell.y + shell.height - 1, 'Utility footer must follow the rendered guide');
      assert.ok(controls.y >= footer.y, 'Utility controls must stay inside the footer');
    }
  }
  if (process.env.GUIDEARR_SCREENSHOT_DIR) {
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${process.env.GUIDEARR_SCREENSHOT_DIR}/appearance-mobile.png` });
  }
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const footerAtEnd = await page.locator('.page-footer').boundingBox();
  assert.ok(footerAtEnd.y >= 0 && footerAtEnd.y + footerAtEnd.height <= 741);
  if (process.env.GUIDEARR_SCREENSHOT_DIR) {
    await page.screenshot({ path: `${process.env.GUIDEARR_SCREENSHOT_DIR}/static-footer-mobile.png` });
  }
  assert.deepEqual(errors, []);
  await context.close();

  const blocked = await browser.newContext();
  await blocked.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage disabled'); } });
  });
  const blockedPage = await blocked.newPage();
  await blockedPage.route('**/api/info', route => route.fulfill({
    json: { version: '0.2.1-alpha', buildDate: null }
  }));
  await blockedPage.goto(origin);
  await blockedPage.locator('.card').first().waitFor();
  await blockedPage.waitForFunction(() => document.getElementById('build-info').textContent.includes('development build'));
  await blockedPage.getByRole('switch', { name: 'Daylight mode' }).click();
  assert.equal(await blockedPage.locator('html').getAttribute('data-theme'), 'light');
  await blockedPage.getByRole('button', { name: 'Change colour palette' }).click();
  await blockedPage.getByRole('button', { name: 'Forest', exact: true }).click();
  assert.equal(await blockedPage.locator('html').getAttribute('data-palette'), 'forest');
  await blocked.close();
  console.log('Appearance browser checks passed: branding, themes/palettes, keyboard control, persistence, relocated Refresh, build link/date, blocked storage, no refetch, and desktop/mobile layout.');
} finally {
  await browser.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
