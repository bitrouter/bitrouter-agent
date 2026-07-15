/**
 * Build a bundled price snapshot from the sibling BitRouter registry so the
 * estimate engine has prices at runtime without needing the checkout.
 *
 *   pnpm sync-registry            # reads ../bitrouter/registry
 *   BITROUTER_REGISTRY=/path pnpm sync-registry
 *
 * For each model id it keeps the CHEAPEST provider's price (blended), joined
 * with the model's open-weight/family metadata.
 */
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const registryDir =
  process.env.BITROUTER_REGISTRY ??
  path.resolve(repoRoot, '../bitrouter/registry');
const outFile = path.resolve(repoRoot, 'src/pricing/registry-snapshot.json');

const IN_W = 0.75;
const OUT_W = 0.25;
const blended = (input: number, output: number): number =>
  IN_W * input + OUT_W * output;

interface PriceEntry {
  input: number;
  output: number;
  provider: string;
}
interface ProviderMeta {
  apiBase?: string;
  env?: string;
}

async function collectProviders(providersDir: string): Promise<{
  prices: Record<string, PriceEntry>;
  providers: Record<string, ProviderMeta>;
}> {
  const prices: Record<string, PriceEntry> = {};
  const providers: Record<string, ProviderMeta> = {};
  const files = (await readdir(providersDir)).filter((f) => f.endsWith('.yaml'));
  for (const f of files) {
    const doc = parse(await readFile(path.join(providersDir, f), 'utf8')) as {
      name?: string;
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
    };
    if (doc?.status && doc.status !== 'active') continue;
    const provider = doc?.name ?? path.basename(f, '.yaml');
    if (doc?.api_base || doc?.auth?.env) {
      providers[provider] = { apiBase: doc.api_base, env: doc.auth?.env };
    }
    for (const m of doc?.models ?? []) {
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
  return { prices, providers };
}

async function collectMeta(
  modelsDir: string,
): Promise<Record<string, { family?: string; openWeights: boolean }>> {
  const meta: Record<string, { family?: string; openWeights: boolean }> = {};
  const files = (await readdir(modelsDir)).filter((f) => f.endsWith('.yaml'));
  for (const f of files) {
    const doc = parse(await readFile(path.join(modelsDir, f), 'utf8'));
    const list: Array<{ id?: string; family?: string; open_weights?: boolean }> =
      Array.isArray(doc) ? doc : ((doc?.models as unknown[]) ?? []);
    for (const m of list) {
      if (!m?.id) continue;
      meta[m.id] = { family: m.family, openWeights: Boolean(m.open_weights) };
    }
  }
  return meta;
}

async function main(): Promise<void> {
  const { prices, providers } = await collectProviders(
    path.join(registryDir, 'providers'),
  );
  const meta = await collectMeta(path.join(registryDir, 'models'));

  const models: Record<
    string,
    { input: number; output: number; provider: string; family?: string; openWeights: boolean }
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
   
  console.log(
    `wrote ${Object.keys(models).length} models (${Object.values(models).filter((m) => m.openWeights).length} open-weight) to ${path.relative(repoRoot, outFile)}`,
  );
}

void main();
