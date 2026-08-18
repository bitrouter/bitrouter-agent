import {
  snapshot,
  priceOf,
  cheapestOpenAlternative,
  blendedRate,
  IN_W,
  OUT_W,
  type Rate,
} from '../pricing/index';
import {
  usd,
  spanDays,
  observedBlendedRate,
  billableTokens,
  type Rollup,
  type ModelRollup,
} from './rollup';

/**
 * Turns a metering rollup into an observed SPEND report — the T1 upgrade of the
 * cold-start rate card. Every figure here is measured: dollars actually
 * charged, tokens actually billed, the rate actually paid.
 *
 * There is no projected saving and no reduction percentage. The old ones were
 * `spendUsd x routineShare x reductionFactor`, where `routineShare` came from a
 * static regex over identifiers (defaulting to 0.3 when the scan had nothing to
 * say) — a guess multiplying REAL METERED DOLLARS, then extrapolated to a
 * monthly `$` headline. All money math is host-side (never model-guessed).
 */

const norm = (s: string): string => s.toLowerCase().replace(/[._/-]/g, '');

/**
 * Resolve a metered (provider, model) to a registry snapshot id. Only two safe
 * matches: an exact `provider/model` key, or an exact normalized model-part
 * match (same model under a differently-named provider). No substring/prefix
 * fallback — it produced order-dependent false matches (`''` → first key,
 * `gpt-5` → `gpt-5.5`). An unmatched model still prices from observed spend.
 */
export function matchRegistryId(
  providerId: string,
  modelId: string,
): string | null {
  const exact = `${providerId}/${modelId}`;
  if (snapshot.models[exact]) return exact;
  const target = norm(modelId);
  if (target.length < 3) return null; // too short to disambiguate safely
  for (const id of Object.keys(snapshot.models)) {
    const modelPart = id.split('/').slice(1).join('/');
    if (norm(modelPart) === target) return id;
  }
  return null;
}

export interface ObservedPerModel {
  providerId: string;
  modelId: string;
  registryId: string | null;
  calls: number;
  errorRate: number;
  avgLatencyMs: number;
  tokens: number;
  spendUsd: number;
  /** $/Mtok actually paid (from real charge÷tokens), or list rate as fallback. */
  effectiveRate: number | null;
  /** Uncached LIST rate, or null when the model is unpriced by our snapshot. */
  listRate: Rate | null;
  /** False when the model is routable but simply absent from the snapshot. */
  priced: boolean;
  openAlt: string | null;
  altRate: Rate | null;
}

export interface ObservedEstimate {
  weights: { input: number; output: number };
  windowDays: number;
  spanDays: number;
  totalCalls: number;
  errorRate: number;
  observedSpendUsd: number;
  monthlySpendUsd: number;
  /** False when <1 day of span makes the monthly extrapolation unreliable. */
  monthlyReliable: boolean;
  /** Fraction of observed spend we could attach a rate to. */
  pricedShare: number;
  perModel: ObservedPerModel[];
  note: string;
}

function perModel(
  m: ModelRollup,
  alt: { id: string; entry: Rate } | null,
): ObservedPerModel {
  const registryId = matchRegistryId(m.providerId, m.modelId);
  const list = registryId ? priceOf(registryId) : undefined;
  const listRate: Rate | null = list
    ? { input: list.input, output: list.output }
    : null;
  const observedRate = observedBlendedRate(m);
  const effectiveRate =
    observedRate ?? (listRate ? blendedRate(listRate) : null);

  return {
    providerId: m.providerId,
    modelId: m.modelId,
    registryId,
    calls: m.calls,
    errorRate: m.calls > 0 ? m.errors / m.calls : 0,
    avgLatencyMs: m.calls > 0 ? m.latencyMsTotal / m.calls : 0,
    tokens: billableTokens(m),
    spendUsd: usd(m.chargeMicroUsd),
    effectiveRate,
    listRate,
    priced: listRate != null,
    openAlt: alt?.id ?? null,
    altRate: alt ? alt.entry : null,
  };
}

export function computeObserved(
  roll: Rollup,
  opts: { windowDays: number },
): ObservedEstimate {
  const altRaw = cheapestOpenAlternative();
  const alt = altRaw
    ? {
        id: altRaw.id,
        entry: { input: altRaw.entry.input, output: altRaw.entry.output },
      }
    : null;
  const models = roll.perModel.map((m) => perModel(m, alt));

  const observedSpendUsd = usd(roll.totalChargeMicroUsd);
  const pricedSpend = models
    .filter((p) => p.effectiveRate != null)
    .reduce((s, p) => s + p.spendUsd, 0);
  const pricedShare = observedSpendUsd > 0 ? pricedSpend / observedSpendUsd : 0;

  const span = spanDays(roll);
  const basisDays = span >= 1 ? span : 1;
  const scale = 30 / basisDays;

  return {
    weights: { input: IN_W, output: OUT_W },
    windowDays: opts.windowDays,
    spanDays: span,
    totalCalls: roll.totalCalls,
    errorRate: roll.totalCalls > 0 ? roll.totalErrors / roll.totalCalls : 0,
    observedSpendUsd,
    monthlySpendUsd: observedSpendUsd * scale,
    monthlyReliable: span >= 1,
    pricedShare,
    perModel: models,
    note:
      (span >= 1
        ? `Observed over ${span.toFixed(1)} day(s) of metered traffic; the monthly figure extrapolates that span to 30 days.`
        : 'Observed over <1 day of metered traffic — the monthly figure is a rough extrapolation.') +
      (pricedShare >= 0.999
        ? ' Every metered model has a list rate in our snapshot.'
        : ` We could attach a list rate to ${(pricedShare * 100).toFixed(0)}% of spend; the rest is metered but unpriced by our snapshot — real dollars we simply cannot rate-compare.`),
  };
}
