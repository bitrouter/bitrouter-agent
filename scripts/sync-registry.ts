/**
 * Build the bundled price snapshot from BitRouter's PUBLISHED registry so the
 * estimate engine has prices at runtime without needing a checkout.
 *
 *   pnpm sync-registry                       # reads the raw dist/registry URLs
 *   BITROUTER_REGISTRY_BASE=<url|dir> pnpm sync-registry
 *
 * It used to read `../bitrouter/registry` — a sibling checkout no npx user has,
 * and no CI runner either. It now reads the two built artifacts.
 *
 * For each model id it keeps the CHEAPEST ELIGIBLE provider's price (blended),
 * joined with the model's open-weight/family metadata.
 *
 * ELIGIBILITY IS THE LOAD-BEARING PART. The built `providers.json` includes
 * BitRouter Cloud itself (`id: bitrouter`, `kind: cloud`) and eleven gateways.
 * Recomputing the cheapest-blended rule over live main, the winning provider
 * changes for 28 of 41 shared ids and 22 of 57 resolve to `bitrouter`. We emit
 * no config, so this cannot misdirect traffic — but it would quote Cloud's
 * price as the user's price in a SELF-HOSTED audit, which is still wrong. So:
 * `status === 'active'` and `kind` not in {cloud, gateway}.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);
const DEFAULT_BASE =
  'https://raw.githubusercontent.com/bitrouter/bitrouter/main/dist/registry';
const base = process.env.BITROUTER_REGISTRY_BASE ?? DEFAULT_BASE;
const outFile = path.resolve(repoRoot, 'src/pricing/registry-snapshot.json');

const IN_W = 0.75;
const OUT_W = 0.25;
const blended = (input: number, output: number): number =>
  IN_W * input + OUT_W * output;

/** Provider kinds whose price is NOT the price a self-hoster pays. */
export const EXCLUDED_KINDS = new Set(['cloud', 'gateway']);

interface DistProvider {
  id?: string;
  name?: string;
  kind?: string | null;
  status?: string;
  api_base?: string;
  auth?: { env?: string };
  models?: Array<{
    id?: string;
    pricing?: {
      input_tokens?: { no_cache?: number };
      output_tokens?: { text?: number };
    };
  }>;
}
interface DistModel {
  id?: string;
  family?: string;
  open_weights?: boolean;
}

/** Active, and not a cloud/gateway reseller. */
export function isEligible(p: DistProvider): boolean {
  if (p.status !== 'active') return false;
  return !EXCLUDED_KINDS.has(p.kind ?? '');
}

async function load<T>(name: string): Promise<T[]> {
  const isUrl = /^https?:\/\//.test(base);
  const text = isUrl
    ? await fetch(`${base}/${name}.json`).then((r) => {
        if (!r.ok) throw new Error(`GET ${base}/${name}.json → ${r.status}`);
        return r.text();
      })
    : await readFile(path.join(base, `${name}.json`), 'utf8');
  const doc = JSON.parse(text) as { data?: T[] };
  if (!Array.isArray(doc.data)) {
    throw new Error(`${name}.json has no \`data\` array`);
  }
  return doc.data;
}

interface PriceEntry {
  input: number;
  output: number;
  provider: string;
}

export function collectProviders(list: DistProvider[]): {
  prices: Record<string, PriceEntry>;
  providers: Record<string, { apiBase?: string; env?: string }>;
  skipped: Array<{ id: string; kind: string | null; status?: string }>;
} {
  const prices: Record<string, PriceEntry> = {};
  const providers: Record<string, { apiBase?: string; env?: string }> = {};
  const skipped: Array<{ id: string; kind: string | null; status?: string }> =
    [];

  for (const doc of list) {
    const provider = doc.id ?? doc.name;
    if (!provider) continue;
    if (!isEligible(doc)) {
      skipped.push({
        id: provider,
        kind: doc.kind ?? null,
        status: doc.status,
      });
      continue;
    }
    if (doc.api_base || doc.auth?.env) {
      providers[provider] = { apiBase: doc.api_base, env: doc.auth?.env };
    }
    for (const m of doc.models ?? []) {
      const input = m?.pricing?.input_tokens?.no_cache;
      const output = m?.pricing?.output_tokens?.text;
      if (!m?.id || typeof input !== 'number' || typeof output !== 'number') {
        continue;
      }
      const cur = prices[m.id];
      if (!cur || blended(input, output) < blended(cur.input, cur.output)) {
        prices[m.id] = { input, output, provider };
      }
    }
  }
  return { prices, providers, skipped };
}

export function collectMeta(
  list: DistModel[],
): Record<string, { family?: string; openWeights: boolean }> {
  const meta: Record<string, { family?: string; openWeights: boolean }> = {};
  for (const m of list) {
    if (!m?.id) continue;
    meta[m.id] = { family: m.family, openWeights: Boolean(m.open_weights) };
  }
  return meta;
}

async function main(): Promise<void> {
  const [providerList, modelList] = await Promise.all([
    load<DistProvider>('providers'),
    load<DistModel>('models'),
  ]);
  const { prices, providers, skipped } = collectProviders(providerList);
  const meta = collectMeta(modelList);

  const models: Record<
    string,
    {
      input: number;
      output: number;
      provider: string;
      family?: string;
      openWeights: boolean;
    }
  > = {};
  for (const [id, price] of Object.entries(prices)) {
    const md = meta[id] ?? { openWeights: false };
    models[id] = {
      input: price.input,
      output: price.output,
      provider: price.provider,
      family: md.family,
      openWeights: md.openWeights,
    };
  }

  await mkdir(path.dirname(outFile), { recursive: true });
  await writeFile(
    outFile,
    JSON.stringify(
      { generatedFrom: 'bitrouter/registry', providers, models },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  const selected = new Set(Object.values(models).map((m) => m.provider));
  console.log(
    `wrote ${Object.keys(models).length} models (${Object.values(models).filter((m) => m.openWeights).length} open-weight) to ${path.relative(repoRoot, outFile)}`,
  );
  console.log(
    `excluded ${skipped.length} provider(s) as cloud/gateway/inactive: ${skipped.map((s) => `${s.id}(${s.kind ?? 'null'}/${s.status})`).join(', ')}`,
  );
  console.log(`selected providers: ${[...selected].sort().join(', ')}`);
}

if (
  process.argv[1] &&
  import.meta.url.endsWith(path.basename(process.argv[1]))
) {
  void main();
}
