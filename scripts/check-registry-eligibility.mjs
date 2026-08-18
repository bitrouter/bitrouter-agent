/**
 * AC-3.2 gate: no provider selected into the bundled snapshot may be BitRouter
 * Cloud itself, any cloud/gateway reseller, or an inactive entry.
 *
 * We emit no routing config, so a wrong pick cannot misdirect traffic — but it
 * would quote a reseller's price as the user's price in a SELF-HOSTED audit.
 * Run by `registry-refresh.yml`; runnable locally with no arguments.
 *
 *   node scripts/check-registry-eligibility.mjs
 *   BITROUTER_REGISTRY_BASE=<url|dir> node scripts/check-registry-eligibility.mjs
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);
const DEFAULT_BASE =
  'https://raw.githubusercontent.com/bitrouter/bitrouter/main/dist/registry';
const base = process.env.BITROUTER_REGISTRY_BASE ?? DEFAULT_BASE;
const EXCLUDED_KINDS = new Set(['cloud', 'gateway']);

/**
 * Exit 2 means "could not fetch" — a transient network problem the caller may
 * retry. Exit 1 is reserved for a REAL eligibility violation, which must never
 * be retried into silence.
 */
async function loadProviders() {
  try {
    if (/^https?:\/\//.test(base)) {
      const res = await fetch(`${base}/providers.json`);
      if (!res.ok) throw new Error(`GET providers.json → ${res.status}`);
      return (await res.json()).data;
    }
    return JSON.parse(await readFile(path.join(base, 'providers.json'), 'utf8'))
      .data;
  } catch (e) {
    console.error(`could not load providers.json: ${e}`);
    process.exit(2);
  }
}

const snapshot = JSON.parse(
  await readFile(path.join(repoRoot, 'src/pricing/registry-snapshot.json'), 'utf8'),
);
const dist = await loadProviders();
const meta = new Map(dist.map((p) => [p.id, p]));

const selected = [
  ...new Set(Object.values(snapshot.models).map((m) => m.provider)),
].sort();

const violations = [];
for (const id of selected) {
  const p = meta.get(id);
  const kind = p ? (p.kind ?? null) : '(absent from dist)';
  const status = p ? p.status : '(absent from dist)';
  const bad =
    id === 'bitrouter' || EXCLUDED_KINDS.has(kind ?? '') || status !== 'active';
  if (bad) violations.push({ id, kind, status });
  console.log(
    `${bad ? 'FAIL' : 'ok  '}  ${id.padEnd(16)} kind=${String(kind).padEnd(12)} status=${status}`,
  );
}

const usedBy = (id) =>
  Object.entries(snapshot.models)
    .filter(([, m]) => m.provider === id)
    .map(([k]) => k);

console.log('---');
console.log(`models in snapshot : ${Object.keys(snapshot.models).length}`);
console.log(`selected providers : ${selected.length}`);
console.log(`named \`bitrouter\`   : ${selected.includes('bitrouter')} (${usedBy('bitrouter').length} model ids)`);
console.log(
  `of kind cloud/gateway: ${selected.some((id) => EXCLUDED_KINDS.has(meta.get(id)?.kind ?? ''))}`,
);
console.log(`violations         : ${violations.length}`);

if (violations.length > 0) {
  console.error(
    `\nA cloud/gateway/inactive provider was selected: ${violations
      .map((v) => `${v.id}(${v.kind}/${v.status})`)
      .join(', ')}\nThat price is not what a self-hoster pays. Fix the filter in scripts/sync-registry.ts.`,
  );
  process.exit(1);
}
console.log('\nOK — every selected provider is a direct, active upstream.');
