import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const palettes = ['violet', 'indigo', 'ocean', 'sky', 'teal', 'forest', 'lime', 'amber', 'orange', 'coral', 'rose', 'slate'];

async function appearance({ storage, info = { version: '0.2.1-alpha', buildDate: '2026-12-12' },
  ok = true, unavailable = false } = {}) {
  const root = { dataset: {} };
  const control = () => ({ attributes: {}, listeners: {}, dataset: {}, focused: false,
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(name, callback) { this.listeners[name] = callback; },
    focus() { this.focused = true; },
    contains(element) { return element === this; } });
  const toggle = control();
  const paletteToggle = control();
  const paletteOptions = palettes.map(palette => {
    const option = control();
    option.dataset.palette = palette;
    return option;
  });
  const palettePanel = { hidden: true, querySelectorAll: () => paletteOptions,
    contains: element => paletteOptions.includes(element) };
  const link = { textContent: 'Guidearr on GitHub' };
  const elements = { 'theme-toggle': toggle, 'palette-toggle': paletteToggle, 'palette-panel': palettePanel, 'build-info': link };
  const listeners = {};
  const requests = [];
  const context = vm.createContext({
    document: {
      documentElement: root,
      addEventListener(name, callback) { listeners[name] = callback; },
      getElementById: id => elements[id]
    },
    localStorage: storage, AbortSignal,
    fetch: async path => {
      requests.push(path);
      if (unavailable) throw new Error('Unavailable');
      return { ok, json: async () => info };
    }
  });
  vm.runInContext(await readFile(new URL('../public/theme.js', import.meta.url), 'utf8'), context);
  return { root, toggle, link, requests, paletteToggle, palettePanel, paletteOptions, listeners, ready: async () => {
    listeners.DOMContentLoaded();
    await new Promise(setImmediate);
  } };
}

test('dark mode is the default and theme changes persist without schedule requests', async () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  const view = await appearance({ storage });
  assert.equal(view.root.dataset.theme, 'dark');
  assert.deepEqual(view.requests, [], 'Theme initialization must happen before DOM ready or network requests');
  await view.ready();
  assert.equal(view.toggle.attributes['aria-checked'], 'false');
  view.toggle.listeners.click();
  assert.equal(view.root.dataset.theme, 'light');
  assert.equal(view.toggle.attributes['aria-checked'], 'true');
  assert.equal(values.get('guidearr.theme'), 'light');
  const restored = await appearance({ storage });
  assert.equal(restored.root.dataset.theme, 'light', 'Saved theme must be applied before styles load');
  await restored.ready();
  assert.equal(restored.toggle.attributes['aria-checked'], 'true');
  view.toggle.listeners.click();
  assert.equal(view.root.dataset.theme, 'dark');
  assert.equal(values.get('guidearr.theme'), 'dark');
  assert.deepEqual(view.requests, ['/api/info']);
});

test('every accent palette is readable in both themes and selected buttons retain white-text contrast', async () => {
  const css = await readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  const luminance = hex => {
    const rgb = hex.match(/[0-9a-f]{2}/gi).map(value => parseInt(value, 16) / 255)
      .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
  };
  const contrast = (a, b) => {
    const first = luminance(a), second = luminance(b);
    return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
  };
  for (const palette of palettes.filter(value => value !== 'violet')) {
    for (const theme of ['dark', 'light']) {
      const selector = theme === 'dark' ? `:root[data-palette="${palette}"]` : `:root[data-theme="light"][data-palette="${palette}"]`;
      const block = css.slice(css.indexOf(selector)).match(/\{([^}]+)\}/)[1];
      const accent = block.match(/--accent: (#[0-9a-f]{6})/)[1];
      const text = block.match(/--accent-2: (#[0-9a-f]{6})/)[1];
      assert.ok(contrast('#ffffff', accent) >= 4.5, `${palette}/${theme} selected button contrast`);
      assert.ok(contrast(text, theme === 'dark' ? '#16181f' : '#ffffff') >= 4.5, `${palette}/${theme} accent text contrast`);
    }
  }
  assert.doesNotMatch(css, /rgba\(109,74,255/, 'Accent tints must follow the selected palette');
});

test('palette choices persist independently of the dark/daylight preference', async () => {
  const values = new Map([['guidearr.theme', 'light']]);
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  const view = await appearance({ storage });
  assert.equal(view.root.dataset.palette, 'violet');
  await view.ready();
  view.paletteToggle.listeners.click();
  assert.equal(view.palettePanel.hidden, false);
  assert.equal(view.paletteToggle.attributes['aria-expanded'], 'true');
  assert.equal(view.paletteOptions[0].focused, true);
  for (const option of view.paletteOptions) {
    if (view.palettePanel.hidden) view.paletteToggle.listeners.click();
    option.listeners.click();
    assert.equal(view.root.dataset.palette, option.dataset.palette);
    assert.equal(values.get('guidearr.palette'), option.dataset.palette);
    assert.equal(view.root.dataset.theme, 'light');
    assert.equal(option.attributes['aria-pressed'], 'true');
    assert.equal(view.paletteOptions.filter(item => item.attributes['aria-pressed'] === 'true').length, 1);
    assert.equal(view.palettePanel.hidden, true);
  }
  const restored = await appearance({ storage });
  assert.equal(restored.root.dataset.palette, 'slate', 'Saved palettes must apply before CSS loads');
  await restored.ready();
  assert.equal(restored.paletteOptions.at(-1).attributes['aria-pressed'], 'true');
  view.toggle.listeners.click();
  assert.equal(view.root.dataset.palette, 'slate');
  assert.deepEqual(view.requests, ['/api/info']);
});

test('palette disclosure closes on Escape or outside clicks and restores focus when appropriate', async () => {
  const view = await appearance();
  await view.ready();
  view.paletteToggle.listeners.click();
  let prevented = false;
  view.listeners.keydown({ key: 'Escape', preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(view.palettePanel.hidden, true);
  assert.equal(view.paletteToggle.focused, true);
  view.paletteToggle.listeners.click();
  view.listeners.click({ target: view.paletteOptions[0] });
  assert.equal(view.palettePanel.hidden, false);
  view.listeners.click({ target: view.paletteToggle });
  assert.equal(view.palettePanel.hidden, false);
  view.listeners.click({ target: {} });
  assert.equal(view.palettePanel.hidden, true);
  assert.equal(view.paletteToggle.attributes['aria-expanded'], 'false');
});

test('invalid or blocked palette storage falls back safely and still allows selection', async () => {
  for (const storage of [{ getItem: () => 'invalid', setItem() {} },
    { getItem() { throw new Error('Blocked'); }, setItem() { throw new Error('Blocked'); } }]) {
    const view = await appearance({ storage });
    await view.ready();
    assert.equal(view.root.dataset.palette, 'violet');
    view.paletteOptions.find(option => option.dataset.palette === 'ocean').listeners.click();
    assert.equal(view.root.dataset.palette, 'ocean');
    assert.equal(view.paletteToggle.focused, true);
  }
});

test('invalid, missing, and blocked storage do not break the appearance switch', async () => {
  for (const storage of [
    undefined, { getItem: () => 'invalid', setItem() {} },
    { getItem() { throw new Error('Blocked'); }, setItem() { throw new Error('Blocked'); } }
  ]) {
    const view = await appearance({ storage });
    await view.ready();
    assert.equal(view.root.dataset.theme, 'dark');
    view.toggle.listeners.click();
    assert.equal(view.root.dataset.theme, 'light');
    assert.equal(view.toggle.attributes['aria-checked'], 'true');
  }
});

test('build footer displays actual version and a stable UTC build date', async () => {
  const view = await appearance({ info: { version: '0.2.1-alpha.42', buildDate: '2026-12-12' } });
  await view.ready();
  assert.equal(view.link.textContent, '0.2.1-alpha.42 (Dec. 12, 2026)');
});

test('source runs and invalid build dates use an honest development label', async () => {
  for (const buildDate of [null, undefined, '2026-02-30', '2026-13-01', '2026-12-12T00:00:00Z', '<script>']) {
    const view = await appearance({ info: { version: '0.2.1-alpha', buildDate } });
    await view.ready();
    assert.equal(view.link.textContent, '0.2.1-alpha (development build)');
  }
});

test('unavailable metadata leaves the GitHub link and theme switch working', async () => {
  for (const options of [{ unavailable: true }, { ok: false }, { info: {} }, { info: null }]) {
    const view = await appearance(options);
    await view.ready();
    assert.equal(view.link.textContent, 'Guidearr on GitHub');
    view.toggle.listeners.click();
    assert.equal(view.root.dataset.theme, 'light');
  }
});

test('appearance HTML keeps Guidearr one word and uses a safe fixed GitHub link', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /<span>Guide<em>arr<\/em><\/span>/);
  assert.ok(html.indexOf('src="/theme.js"') < html.indexOf('href="/styles.css"'));
  assert.match(html, /id="theme-toggle"[^>]*role="switch"[^>]*aria-checked="false"/);
  const toggle = html.match(/<button[^>]*id="theme-toggle"[^>]*>([\s\S]*?)<\/button>/)[1];
  assert.doesNotMatch(toggle, />Daylight mode</);
  assert.ok(toggle.indexOf('theme-moon') < toggle.indexOf('theme-track'));
  assert.ok(toggle.indexOf('theme-track') < toggle.indexOf('theme-sun'));
  assert.equal([...toggle.matchAll(/<svg[^>]*aria-hidden="true"[^>]*focusable="false"/g)].length, 2);
  assert.match(html, /id="build-info"[^>]*href="https:\/\/github\.com\/cbneufeld\/guidearr"[^>]*rel="noopener noreferrer"/);
  const footerStart = html.indexOf('<aside class="appearance-controls"');
  assert.doesNotMatch(html.slice(0, footerStart), /id="refresh"/);
  assert.equal([...html.matchAll(/id="refresh"/g)].length, 1);
  assert.match(html.slice(footerStart), /id="refresh"[^>]*aria-label="Refresh"/);
  assert.match(html, /id="palette-toggle"[^>]*aria-expanded="false"[^>]*aria-controls="palette-panel"/);
});

test('utility controls and version link live in a static footer after the guide', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const controls = html.match(/<aside class="appearance-controls"[^>]*>([\s\S]*?)<\/aside>/)[1];
  const footerHtml = html.match(/<footer class="page-footer"[^>]*>([\s\S]*?)<\/footer>/)[1];
  assert.doesNotMatch(controls, /id="build-info"/);
  for (const id of ['refresh', 'palette-toggle', 'palette-panel', 'theme-toggle']) {
    assert.ok(controls.includes(`id="${id}"`));
    assert.ok(footerHtml.includes(`id="${id}"`));
    assert.ok(html.indexOf(`id="${id}"`) > html.indexOf('<footer'));
  }
  assert.ok(footerHtml.indexOf('id="build-info"') > footerHtml.indexOf('</aside>'));
  assert.ok(html.indexOf('<footer') > html.indexOf('<main'));
  const css = await readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  const footer = css.match(/\.page-footer \{([^}]+)\}/)[1];
  assert.doesNotMatch(footer, /position:\s*(fixed|sticky|absolute)/);
  assert.match(footer, /flex-direction: column/);
  assert.match(footer, /align-items: flex-end/);
  const utilityRow = css.match(/\.appearance-controls \{([^}]+)\}/)[1];
  assert.match(utilityRow, /position: relative/);
  assert.doesNotMatch(utilityRow, /box-shadow:|background:|border:/);
  const panel = css.match(/\.palette-panel \{([^}]+)\}/)[1];
  assert.match(panel, /bottom: calc\(100% \+ 10px\)/);
  assert.doesNotMatch(panel, /(?:^|;)\s*top:/);
});

test('palette picker offers twelve square colour-only choices with names for tooltips and assistive technology', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const buttons = [...html.matchAll(/<button[^>]*class="palette-option"[^>]*>[\s\S]*?<\/button>/g)].map(match => match[0]);
  assert.equal(buttons.length, 12);
  assert.deepEqual(buttons.map(button => button.match(/data-palette="([^"]+)"/)[1]), palettes);
  for (const button of buttons) {
    const name = button.match(/aria-label="([^"]+)"/)[1];
    assert.ok(button.includes(`title="${name}"`));
    assert.equal(button.replace(/<[^>]+>/g, '').trim(), '', 'Swatches must not show word labels');
  }
  const css = await readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  assert.match(css, /grid-template-columns: repeat\(6, 1fr\)/);
  assert.match(css, /\.palette-option\[aria-pressed="true"\]::after/);
});

test('both theme palettes retain readable text and status colors on panel backgrounds', async () => {
  const css = await readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  const luminance = hex => {
    const channels = hex.match(/[0-9a-f]{2}/gi).map(value => parseInt(value, 16) / 255)
      .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  };
  for (const block of [css.match(/:root \{([^}]+)\}/)[1], css.match(/:root\[data-theme="light"\] \{([^}]+)\}/)[1]]) {
    const colors = Object.fromEntries([...block.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map(match => [match[1], match[2]]));
    for (const name of ['text', 'muted', 'accent-2', 'gold', 'green', 'red', 'blue']) {
      const foreground = luminance(colors[name]);
      const background = luminance(colors.panel);
      const ratio = (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
      assert.ok(ratio >= 4.5, `${name} needs text contrast of at least 4.5:1 (got ${ratio.toFixed(2)})`);
    }
  }
});
