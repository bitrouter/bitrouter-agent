import {
  blendedRate,
  cheapestOpenAlternative,
  priceOf,
  providerMeta,
  snapshot,
  type ModelEntry,
} from '../pricing/index';
import type { ScanResult } from './scan';

/**
 * Resolve the two tiers `bitrouter policy init` requires, as `provider:model`.
 *
 * Bare ids do NOT resolve at routing time — the tier string must name the
 * provider — so every value produced here carries one. Registry provider ids
 * are mapped onto the ids `bitrouter init` actually declares.
 */
const PROVIDER_ALIAS: Record<string, string> = {
  'google-ai': 'google',
};

/**
 * The providers a stock `bitrouter init` config declares (verified against
 * 1.0.0-alpha.26). A tier naming anything outside this set needs the provider
 * added to `providers:` first.
 *
 * This matters more than it looks. `bitrouter policy init` accepts a tier ref
 * for an undeclared provider, `config validate` reports the config valid, and
 * `policy check` binds the preset — and the tier still never routes, because
 * no provider backs it. The failure is silent and survives exactly the two
 * commands this audit tells the user to re-run, so the audit has to name the
 * prerequisite itself.
 */
export const STOCK_PROVIDERS = new Set([
  'openai',
  'anthropic',
  'google',
  'openrouter',
]);

/** `anthropic/claude-opus-4.8` → `anthropic:claude-opus-4.8`. */
export function toTierRef(registryId: string, entry?: ModelEntry): string {
  const slash = registryId.indexOf('/');
  const provider =
    entry?.provider ?? (slash > 0 ? registryId.slice(0, slash) : '');
  const serviceId = slash > 0 ? registryId.slice(slash + 1) : registryId;
  const p = PROVIDER_ALIAS[provider] ?? provider;
  return p ? `${p}:${serviceId}` : serviceId;
}

/** The provider half of a `provider:model` tier ref. */
export function providerOf(tierRef: string): string {
  const i = tierRef.indexOf(':');
  return i > 0 ? tierRef.slice(0, i) : '';
}

export interface Tiers {
  strong: string;
  economy: string;
  /** True when both tiers came from models actually found in the codebase. */
  fromCodebase: boolean;
}

/**
 * Fallbacks when the scan resolved nothing. Economy is the cheapest
 * OPEN-WEIGHT model, deliberately: that is the model the audit's prose names
 * as the economy candidate, and the two must not disagree.
 */
function fallbacks(): { strong: string; economy: string } {
  const entries = Object.entries(snapshot.models);
  const sorted = [...entries].sort(
    (a, b) => blendedRate(a[1]) - blendedRate(b[1]),
  );
  const dearest = sorted[sorted.length - 1];
  const open = cheapestOpenAlternative();
  return {
    strong: dearest
      ? toTierRef(dearest[0], dearest[1])
      : 'anthropic:claude-sonnet-4-5',
    economy: open
      ? toTierRef(open.id, open.entry)
      : 'anthropic:claude-haiku-4-5',
  };
}

/**
 * Strong = the most expensive registry-resolved model the codebase actually
 * uses (that is the one worth escalating to). Economy = the cheapest priced
 * model in use, else the cheapest open-weight model in the registry.
 */
export function resolveTiers(scan: ScanResult): Tiers {
  const priced = scan.models
    .map((u) => {
      const id = u.registryId;
      const entry = id ? priceOf(id) : undefined;
      return id && entry ? { id, entry, rate: blendedRate(entry) } : null;
    })
    .filter(
      (x): x is { id: string; entry: ModelEntry; rate: number } => x !== null,
    )
    .sort((a, b) => a.rate - b.rate);

  const fb = fallbacks();
  if (priced.length === 0) return { ...fb, fromCodebase: false };

  const dearest = priced[priced.length - 1];
  const cheapest = priced[0];
  const strong = toTierRef(dearest.id, dearest.entry);
  const economy =
    cheapest.id === dearest.id
      ? fb.economy
      : toTierRef(cheapest.id, cheapest.entry);
  return { strong, economy, fromCodebase: cheapest.id !== dearest.id };
}

export interface ProviderPrereq {
  provider: string;
  apiBase?: string;
  env?: string;
}

/**
 * Providers named by these tiers that a stock `bitrouter init` config does not
 * declare. Each must be added to `providers:` or its tier will never route.
 */
export function providerPrereqs(tiers: Tiers): ProviderPrereq[] {
  const out: ProviderPrereq[] = [];
  for (const provider of new Set(
    [tiers.strong, tiers.economy].map(providerOf).filter(Boolean),
  )) {
    if (STOCK_PROVIDERS.has(provider)) continue;
    const meta = providerMeta(provider);
    out.push({ provider, apiBase: meta?.apiBase, env: meta?.env });
  }
  return out;
}

/** The copy-pasteable onboarding command block for this codebase. */
export function commandBlock(tiers: Tiers): string {
  return [
    'bitrouter init                       # once, if you have no config yet',
    'bitrouter policy init auto --preset auto \\',
    `  --strong  ${tiers.strong} \\`,
    `  --economy ${tiers.economy}`,
  ].join('\n');
}
