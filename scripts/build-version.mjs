import { readFile, writeFile, appendFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function buildVersion(baseVersion, { ref, runNumber, runAttempt = '1' } = {}) {
  const match = typeof baseVersion === 'string' &&
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/.exec(baseVersion);
  if (!match || match[0] !== baseVersion || (match[4] && match[4].split('.').some(id =>
    !id || (/^\d+$/.test(id) && id.length > 1 && id.startsWith('0')))) ||
    (match[5] && match[5].split('.').some(id => !id))) {
    throw new Error('The package version must be valid semantic versioning.');
  }
  if (ref !== 'refs/heads/develop') return baseVersion;
  if (typeof runNumber !== 'string' || runNumber.trim() !== runNumber || !/^[1-9]\d*$/.test(runNumber) ||
      typeof runAttempt !== 'string' || runAttempt.trim() !== runAttempt || !/^[1-9]\d*$/.test(runAttempt)) {
    throw new Error('Development builds require positive workflow run and attempt numbers.');
  }
  const base = baseVersion.split('+')[0];
  const prerelease = match[4] ? base : `${base}-dev`;
  const version = `${prerelease}.${runNumber}${runAttempt === '1' ? '' : `.${runAttempt}`}`;
  if (version.length > 128) throw new Error('The development version exceeds the Docker tag length limit.');
  return version;
}

async function prepareBuild() {
  const file = resolve('package.json');
  const contents = await readFile(file, 'utf8');
  const pkg = JSON.parse(contents);
  const version = buildVersion(pkg.version, {
    ref: process.env.GITHUB_REF,
    runNumber: process.env.GITHUB_RUN_NUMBER,
    runAttempt: process.env.GITHUB_RUN_ATTEMPT
  });
  if (process.env.GITHUB_REF === 'refs/heads/develop') {
    pkg.version = version;
    await writeFile(file, JSON.stringify(pkg, null, 2) + '\n');
  }
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT, `version=${version}\n`);
  }
  console.log(`Image version: ${version}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  prepareBuild().catch(error => { console.error(error.message); process.exitCode = 1; });
}
