import snapshotData from './registry-snapshot.json';

export interface ModelEntry {
  input: number;
  output: number;
  provider: string;
  family?: string;
  openWeights: boolean;
}
export interface ProviderMeta {
  apiBase?: string;
  env?: string;
}
export interface RegistrySnapshot {
  generatedFrom?: string;
  providers?: Record<string, ProviderMeta>;
  models: Record<string, ModelEntry>;
}

export const snapshot: RegistrySnapshot = snapshotData as RegistrySnapshot;

export function providerMeta(
  name: string,
  snap: RegistrySnapshot = snapshot,
): ProviderMeta | undefined {
  return snap.providers?.[name];
}

/** Blended $/Mtok weights (input-heavy, matching typical agent traffic). */
export const IN_W = 0.75;
export const OUT_W = 0.25;

export interface Rate {
  input: number;
  output: number;
}

export function blendedRate(r: Rate): number {
  return IN_W * r.input + OUT_W * r.output;
}

export function priceOf(
  id: string,
  snap: RegistrySnapshot = snapshot,
): ModelEntry | undefined {
  return snap.models[id];
}

export interface OpenAlt {
  id: string;
  entry: ModelEntry;
}

/** The cheapest open-weight model in the snapshot, by blended rate. */
export function cheapestOpenAlternative(
  snap: RegistrySnapshot = snapshot,
): OpenAlt | undefined {
  let best: OpenAlt | undefined;
  let bestRate = Infinity;
  for (const [id, entry] of Object.entries(snap.models)) {
    if (!entry.openWeights) continue;
    const r = blendedRate(entry);
    if (r < bestRate) {
      bestRate = r;
      best = { id, entry };
    }
  }
  return best;
}

export interface EstimateInput {
  id: string;
}

export interface PerModelEstimate {
  current: string;
  /** Uncached LIST price, or null when this model is not in our snapshot. */
  currentRate: Rate | null;
  /**
   * False when the model is declared and routable but simply absent from the
   * bundled registry. NEVER render an unpriced model as a 0 — the registry is
   * curated by editorial decision, not exhaustive (`gpt-4o-mini`,
   * `claude-3-5-*`, llama and mistral are absent upstream and always will be),
   * so fetching more often does not fix coverage.
   */
  priced: boolean;
  openAlt: string | null;
  altRate: Rate | null;
}

export interface Estimate {
  weights: { input: number; output: number };
  perModel: PerModelEstimate[];
  /** How many of the detected models we could attach a list price to. */
  pricedCount: number;
  note: string;
}

/**
 * Build the SPEND SURFACE: which models are in use, what each lists at, and
 * what the cheapest open-weight alternative in the snapshot lists at.
 *
 * There is deliberately no headline percentage. The old `blendedReductionPct`
 * was an unweighted mean, over distinct model-id strings found by a regex, of
 * `routineShare x (1 - altRate/curRate)` — so a model id appearing only in a
 * `__tests__` file became a full-weight row while an unpriced workhorse was
 * dropped from the denominator entirely. Nothing here is multiplied by a
 * guessed share.
 */
export function computeEstimate(
  inputs: EstimateInput[],
  snap: RegistrySnapshot = snapshot,
): Estimate {
  const alt = cheapestOpenAlternative(snap);
  const perModel: PerModelEstimate[] = inputs.map((m) => {
    const cur = priceOf(m.id, snap);
    return {
      current: m.id,
      currentRate: cur ? { input: cur.input, output: cur.output } : null,
      priced: Boolean(cur),
      openAlt: alt?.id ?? null,
      altRate: alt
        ? { input: alt.entry.input, output: alt.entry.output }
        : null,
    };
  });
  return {
    weights: { input: IN_W, output: OUT_W },
    perModel,
    pricedCount: perModel.filter((p) => p.priced).length,
    note: PRICE_CAVEAT,
  };
}

/** Attached to every rendering of these rates. */
export const PRICE_CAVEAT =
  'Uncached list prices from the bundled BitRouter registry snapshot. Agentic traffic is cache-heavy, so the rate you actually pay is typically well below list. Models absent from the snapshot are unpriced by us, not free.';
