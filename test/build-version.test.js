import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { buildVersion } from '../scripts/build-version.mjs';

const develop = { ref: 'refs/heads/develop', runNumber: '42' };

test('development versions append the workflow number and distinguish reruns', () => {
  assert.equal(buildVersion('0.2.1-alpha', develop), '0.2.1-alpha.42');
  assert.equal(buildVersion('0.2.1-alpha', { ...develop, runNumber: '43' }), '0.2.1-alpha.43');
  assert.equal(buildVersion('0.2.1-alpha', { ...develop, runAttempt: '1' }), '0.2.1-alpha.42');
  assert.equal(buildVersion('0.2.1-alpha', { ...develop, runAttempt: '2' }), '0.2.1-alpha.42.2');
  assert.equal(buildVersion('1.2.3-rc.1', develop), '1.2.3-rc.1.42');
});

test('stable bases gain a development prerelease and build metadata is excluded from Docker tags', () => {
  assert.equal(buildVersion('1.2.3', develop), '1.2.3-dev.42');
  assert.equal(buildVersion('1.2.3+source.abc', develop), '1.2.3-dev.42');
  assert.equal(buildVersion('0.2.1-alpha+source.abc', develop), '0.2.1-alpha.42');
});

test('main, releases, pull requests, and other branches retain the source version', () => {
  for (const ref of ['refs/heads/main', 'refs/tags/v0.2.1-alpha', 'refs/pull/1/merge', 'refs/heads/develop-fix', undefined]) {
    assert.equal(buildVersion('0.2.1-alpha', { ref }), '0.2.1-alpha');
  }
});

test('invalid base versions, run numbers, and oversized image tags fail closed', () => {
  for (const version of ['', undefined, 'v0.2.1-alpha', '01.2.3', '1.02.3', '1.2.03',
    '1.2.3-alpha..1', '1.2.3-alpha.01', '1.2.3+meta..data', '1.2.3\n', '1.2.3\nversion=bad', '1.2.3-']) {
    assert.throws(() => buildVersion(version, develop));
  }
  for (const value of ['', '0', '01', '-1', '1.5', '42\n', '2\nversion=bad', 42, null]) {
    assert.throws(() => buildVersion('0.2.1-alpha', { ...develop, runNumber: value }));
    assert.throws(() => buildVersion('0.2.1-alpha', { ...develop, runAttempt: value }));
  }
  assert.throws(() => buildVersion('0.2.1-alpha', { ref: 'refs/heads/develop' }));
  assert.throws(() => buildVersion(`1.2.3-${'a'.repeat(120)}`, develop), /length limit/);
});

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'guidearr-build-version-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const pkg = join(dir, 'package.json');
  const output = join(dir, 'output');
  const original = '{\n  "name": "fixture",\n  "version": "0.2.1-alpha",\n  "private": true\n}\n';
  await writeFile(pkg, original);
  await writeFile(output, 'existing=value\n');
  const run = (overrides = {}) => {
    const env = { ...process.env, GITHUB_REF: 'refs/heads/develop', GITHUB_RUN_NUMBER: '42',
      GITHUB_RUN_ATTEMPT: '1', GITHUB_OUTPUT: output, ...overrides };
    return spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/build-version.mjs', import.meta.url))],
      { cwd: dir, env, encoding: 'utf8' });
  };
  return { pkg, output, original, run };
}

test('CLI stamps only the workspace package and appends the computed workflow output', async t => {
  const { pkg, output, run } = await workspace(t);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(await readFile(pkg, 'utf8')),
    { name: 'fixture', version: '0.2.1-alpha.42', private: true });
  assert.equal(await readFile(output, 'utf8'), 'existing=value\nversion=0.2.1-alpha.42\n');
});

test('CLI leaves main and release packages byte-for-byte unchanged', async t => {
  const { pkg, output, original, run } = await workspace(t);
  for (const GITHUB_REF of ['refs/heads/main', 'refs/tags/v0.2.1-alpha']) {
    const result = run({ GITHUB_REF });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(await readFile(pkg, 'utf8'), original);
  }
  assert.equal(await readFile(output, 'utf8'), 'existing=value\nversion=0.2.1-alpha\nversion=0.2.1-alpha\n');
});

test('CLI validation failures do not modify package metadata or workflow outputs', async t => {
  const { pkg, output, original, run } = await workspace(t);
  const result = run({ GITHUB_RUN_NUMBER: '' });
  assert.notEqual(result.status, 0);
  assert.equal(await readFile(pkg, 'utf8'), original);
  assert.equal(await readFile(output, 'utf8'), 'existing=value\n');
});
