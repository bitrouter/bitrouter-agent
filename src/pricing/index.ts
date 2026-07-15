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

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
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

/**
 * Blended cost reduction from routing `routineShare` of a model's calls to the
 * open alternative: `routineShare * (1 - altBlended/currentBlended)`, clamped
 * to [0, 1]. Derivation in SPEC §12.
 */
export function blendedReductionPct(
  current: Rate,
  alt: Rate,
  routineShare: number,
): number {
  const cur = blendedRate(current);
  if (cur <= 0) return 0;
  const raw = clamp01(routineShare) * (1 - blendedRate(alt) / cur);
  return clamp01(raw);
}

export interface EstimateInput {
  id: string;
  routineShare: number;
}

export interface PerModelEstimate {
  current: string;
  currentRate: Rate | null;
  openAlt: string | null;
  altRate: Rate | null;
  routineShare: number;
  reductionPct: number;
}

export interface Estimate {
  weights: { input: number; output: number };
  perModel: PerModelEstimate[];
  blendedReductionPct: number;
  note: string;
}

/**
 * Build the rate-card estimate. The agent supplies the frontier models and
 * their routine shares; all money math is done here (host-side, trusted).
 */
export function computeEstimate(
  inputs: EstimateInput[],
  snap: RegistrySnapshot = snapshot,
): Estimate {
  const alt = cheapestOpenAlternative(snap);
  const perModel: PerModelEstimate[] = inputs.map((m) => {
    const cur = priceOf(m.id, snap);
    const routineShare = clamp01(m.routineShare);
    const reductionPct =
      cur && alt ? blendedReductionPct(cur, alt.entry, routineShare) : 0;
    return {
      current: m.id,
      currentRate: cur ? { input: cur.input, output: cur.output } : null,
      openAlt: alt?.id ?? null,
      altRate: alt
        ? { input: alt.entry.input, output: alt.entry.output }
        : null,
      routineShare,
      reductionPct,
    };
  });
  const known = perModel.filter((p) => p.currentRate);
  const blended = known.length
    ? known.reduce((s, p) => s + p.reductionPct, 0) / known.length
    : 0;
  return {
    weights: { input: IN_W, output: OUT_W },
    perModel,
    blendedReductionPct: blended,
    note: "Cold-start estimate: a blended-rate comparison at the stated routine share, not an observed bill. routineShare is the agent's per-model judgment; the open alternative is the cheapest open-weight model in the bundled registry snapshot.",
  };
}
