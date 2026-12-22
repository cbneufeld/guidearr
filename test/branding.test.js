import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { networkBrand } from '../public/networks.js';
import { studioBrand } from '../public/movies.js';

test('Guidearr PNG icons have the expected sizes and support transparency', async () => {
  for (const size of [16, 32, 64, 128, 180, 512]) {
    const file = size === 512 ? 'guidearr.png' : `guidearr-${size}.png`;
    const bytes = await readFile(new URL(`../public/${file}`, import.meta.url));
    assert.deepEqual(bytes.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    assert.equal(bytes.toString('ascii', 12, 16), 'IHDR');
    assert.equal(bytes.readUInt32BE(16), size);
    assert.equal(bytes.readUInt32BE(20), size);
    assert.equal(bytes[25], 6, 'Icons must be RGBA PNGs, not flattened JPEG conversions');
    assert.equal(bytes[24], 8);
    const chunks = [];
    for (let offset = 8; offset + 12 <= bytes.length;) {
      const length = bytes.readUInt32BE(offset);
      if (bytes.toString('ascii', offset + 4, offset + 8) === 'IDAT') {
        chunks.push(bytes.subarray(offset + 8, offset + 8 + length));
      }
      offset += length + 12;
    }
    const firstRow = inflateSync(Buffer.concat(chunks));
    assert.ok(firstRow[0] <= 4);
    // Every PNG filter predicts zero for the first pixel of the first row.
    assert.equal(firstRow[4], 0, 'The outer corner must actually be transparent');
  }
});

test('logo artwork uses theme-aware inks while History preserves its flat gold mark', async () => {
  for (const file of ['networks.svg', 'studios.svg']) {
    const svg = await readFile(new URL(`../public/${file}`, import.meta.url), 'utf8');
    for (const [, id, body] of svg.matchAll(/<symbol id="([^"]+)"([\s\S]*?)<\/symbol>/g)) {
      assert.match(body, /fill="(?:currentColor|var\(--logo-)/, `${file}#${id} must follow the theme`);
    }
    if (file === 'studios.svg') assert.doesNotMatch(svg, /fill="#ffffff"/);
    if (file === 'networks.svg') {
      const history = svg.match(/<symbol id="history"([\s\S]*?)<\/symbol>/)[1];
      assert.match(history, /fill="var\(--logo-history, #ffc42c\)"/);
      assert.match(history, /fill="#EE2D2B"/);
      assert.match(history, /fill="currentColor"/);
      assert.doesNotMatch(history, /linearGradient|fill-opacity/);
    }
  }
});

test('ICO includes small and high-density browser icon sizes', async () => {
  const bytes = await readFile(new URL('../public/guidearr.ico', import.meta.url));
  assert.equal(bytes.readUInt16LE(0), 0);
  assert.equal(bytes.readUInt16LE(2), 1);
  assert.equal(bytes.readUInt16LE(4), 4);
  assert.deepEqual(Array.from({ length: 4 }, (_, index) => bytes[6 + index * 16]), [16, 32, 48, 64]);
});

test('header and favicon links use the bundled Guidearr artwork', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /class="logo-icon"[^>]*src="\/guidearr-64\.png"[^>]*srcset="\/guidearr-128\.png 2x"/);
  assert.match(html, /rel="icon"[^>]*sizes="32x32"[^>]*href="\/guidearr-32\.png"/);
  assert.match(html, /rel="apple-touch-icon"[^>]*sizes="180x180"[^>]*href="\/guidearr-180\.png"/);
  assert.doesNotMatch(html, /class="dot"|📺/);
});

test('every bundled network and studio badge has vector artwork and recorded provenance', async () => {
  const manifest = JSON.parse(await readFile(new URL('../public/brand-artwork.json', import.meta.url), 'utf8'));
  for (const [file, resolver, module] of [
    ['networks.svg', networkBrand, 'networks.js'],
    ['studios.svg', studioBrand, 'movies.js']
  ]) {
    const svg = await readFile(new URL(`../public/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(svg, /<text\b|<script\b|<image\b|<foreignObject\b|<style\b|\son\w+=|href=|<!DOCTYPE|<!ENTITY/i);
    const symbols = [...svg.matchAll(/<symbol id="([^"]+)"[^>]*viewBox="([^"]+)"[^>]*>([\s\S]*?)<\/symbol>/g)];
    assert.ok(symbols.length > 0);
    const ids = symbols.map(([, id]) => id);
    assert.equal(new Set(ids).size, ids.length);
    for (const [, id, viewBox, body] of symbols) {
      assert.match(body, /<(?:path\b[^>]*\bd|polygon\b[^>]*\bpoints)="[^"]+"/, `${file}#${id} must contain real vector geometry`);
      const bounds = viewBox.split(/\s+/).map(Number);
      assert.ok(bounds.length === 4 && bounds.every(Number.isFinite) && bounds[2] > 0 && bounds[3] > 0);
      const record = manifest.find(entry => entry.file === file && entry.id === id);
      assert.ok(record?.source && record?.license && record?.author, `Missing provenance for ${file}#${id}`);
    }
    const source = await readFile(new URL(`../public/${module}`, import.meta.url), 'utf8');
    const aliases = source.match(/Object\.entries\(\{([\s\S]*?)\}\)/)[1];
    for (const [, id, names] of aliases.matchAll(/^\s+(\w+): \[([^\]]+)\]/gm)) {
      assert.ok(ids.includes(id), `Missing sprite entry ${file}#${id}`);
      for (const [, name] of names.matchAll(/'([^']+)'/g)) assert.equal(resolver(name).id, id);
    }
    assert.deepEqual(manifest.filter(entry => entry.file === file).map(entry => entry.id).sort(), [...ids].sort());
  }
});
