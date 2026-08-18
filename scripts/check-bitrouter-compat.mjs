/**
 * AC-3.3 gate: fetch BitRouter's published config schema, extract the version
 * from its `$id` (release-plz bumps it on every release), and fail when that
 * version leaves this package's declared `bitrouter.supportedRange`.
 *
 *   node scripts/check-bitrouter-compat.mjs
 *   BITROUTER_SCHEMA_URL=<url|file> node scripts/check-bitrouter-compat.mjs
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import semver from 'semver';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);
const url =
  process.env.BITROUTER_SCHEMA_URL ??
  'https://raw.githubusercontent.com/bitrouter/bitrouter/main/dist/schema/bitrouter.config.schema.json';

/** Exit 2 = could not fetch (retryable). Exit 1 = a real range violation. */
async function loadSchema() {
  try {
    if (/^https?:\/\//.test(url)) {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
      return res.json();
    }
    return JSON.parse(await readFile(url, 'utf8'));
  } catch (e) {
    console.error(`could not load the schema: ${e}`);
    process.exit(2);
  }
}

/** `https://bitrouter.dev/schema/v1.0.0-alpha.27/config.schema.json` → `1.0.0-alpha.27` */
export function versionFromId(id) {
  const m = /\/v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\//.exec(id ?? '');
  return m ? m[1] : null;
}

const pkg = JSON.parse(
  await readFile(path.join(repoRoot, 'package.json'), 'utf8'),
);
const range = pkg.bitrouter?.supportedRange;
if (!range) {
  console.error('package.json declares no `bitrouter.supportedRange`.');
  process.exit(1);
}

const schema = await loadSchema();
const id = schema.$id;
const version = versionFromId(id);

console.log(`schema $id       : ${id}`);
console.log(`schema version   : ${version}`);
console.log(`supportedRange   : ${range}`);

if (!version) {
  console.error(`\nCould not extract a version from $id: ${id}`);
  process.exit(1);
}

const inRange = semver.satisfies(version, range, { includePrerelease: true });
console.log(`in range         : ${inRange}`);

if (!inRange) {
  console.error(
    `\nBitRouter ${version} is outside \`${range}\`. The audit's commands are written against that range — re-verify them against the new CLI, then widen the range in package.json.`,
  );
  process.exit(1);
}
console.log('\nOK — the published schema version is inside supportedRange.');
