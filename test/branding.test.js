import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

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
